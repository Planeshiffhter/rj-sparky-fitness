import { checkAuthzed } from '../../auth/rebac/r22Authzed.js';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  F09RebacTenantRepository,
  PolicyReplayConflict,
  type RebacPolicyRecord,
} from '../../auth/rebac/f09RebacTenantRepository.js';
import {
  buildCloudEvent,
  TenantResilienceController,
  writeSseEvents,
  type DbClientFactory,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.r22_authzed_rebac_tenant_isolation.v1';
const CLOUD_EVENT_SOURCE = '/api/v2/rebac-isolation';

const identifierPattern = /^[a-zA-Z0-9_:-]+$/;

const createPolicySchema = z.object({
  object_type: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(identifierPattern, 'Invalid object_type format'),
  object_id: z.string().trim().min(1).max(128),
  relation: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(identifierPattern, 'Invalid relation format'),
  subject_type: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(identifierPattern, 'Invalid subject_type format')
    .default('user'),
  subject_id: z.string().trim().min(1).max(128),
  effect: z.enum(['allow', 'deny']).default('allow'),
  caveat: z.record(z.string(), z.unknown()).default({}),
  status: z.enum(['active', 'inactive']).default('active'),
});

const checkPermissionSchema = z.object({
  object_type: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(identifierPattern, 'Invalid object_type format'),
  object_id: z.string().trim().min(1).max(128),
  relation: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(identifierPattern, 'Invalid relation format'),
  subject_id: z.string().trim().min(1).max(128),
});

const updatePolicySchema = z
  .object({
    expected_version: z.number().int().positive(),
    effect: z.enum(['allow', 'deny']).optional(),
    relation: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(identifierPattern, 'Invalid relation format')
      .optional(),
    caveat: z.record(z.string(), z.unknown()).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .refine(
    (data) =>
      data.effect !== undefined ||
      data.relation !== undefined ||
      data.caveat !== undefined ||
      data.status !== undefined,
    { message: 'At least one mutable field must be supplied for update.' }
  );

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const idParamSchema = z.object({
  id: z.uuid(),
});

export interface F09RebacTenantRouterDeps {
  repository?: F09RebacTenantRepository;
  dbClientFactory?: DbClientFactory;
  authGuardOptions?: ProdAuthGuardOptions;
  resilienceController?: TenantResilienceController;
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: { code, message },
    ...(extra ?? {}),
  });
}

function getParamId(req: AuthenticatedProdRequest): string | null {
  const raw = req.params.id;
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const parsed = idParamSchema.safeParse({ id: candidate });
  return parsed.success ? parsed.data.id : null;
}

function enforceResilience(
  resilience: TenantResilienceController,
  tenantId: string,
  res: Response,
  isPermissionCheck = false
): boolean {
  if (!resilience.consumeRateToken(tenantId)) {
    res.setHeader('Retry-After', '1');
    sendError(
      res,
      429,
      'RATE_LIMITED',
      'Tenant rate limit exceeded for ReBAC isolation service.'
    );
    return false;
  }

  if (
    resilience.isCircuitOpen(tenantId) ||
    resilience.isTenantDegraded(tenantId)
  ) {
    sendError(
      res,
      503,
      'SERVICE_DEGRADED',
      'Tenant ReBAC isolation service is degraded; fail-closed active.',
      isPermissionCheck
        ? {
            degraded: true,
            allowed: false,
            decision: 'default_deny',
          }
        : { degraded: true }
    );
    return false;
  }

  return true;
}

function buildPolicyEvent(
  action: string,
  policy: RebacPolicyRecord
): ReturnType<typeof buildCloudEvent> {
  return buildCloudEvent(
    CLOUD_EVENT_TYPE,
    CLOUD_EVENT_SOURCE,
    `tenant/${policy.tenant_id}/policy/${policy.id}`,
    {
      action,
      policy_id: policy.id,
      tenant_id: policy.tenant_id,
      object_type: policy.object_type,
      object_id: policy.object_id,
      relation: policy.relation,
      subject_type: policy.subject_type,
      subject_id: policy.subject_id,
      effect: policy.effect,
      status: policy.status,
      version: policy.version,
    }
  );
}

export function createF09RebacTenantRouter(
  deps: F09RebacTenantRouterDeps = {}
): Router {
  const router = Router();
  const repository =
    deps.repository ?? new F09RebacTenantRepository(deps.dbClientFactory);
  const resilience =
    deps.resilienceController ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    requiredRoles: ['viewer', 'member', 'coach', 'admin', 'owner'],
    requireWriteAccess: false,
    ...(deps.authGuardOptions ?? {}),
  });

  const writeGuard = createProdAuthGuard({
    requiredRoles: ['member', 'coach', 'admin', 'owner'],
    requireWriteAccess: true,
    ...(deps.authGuardOptions ?? {}),
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F09',
      service: 'r22-authzed-rebac-tenant-isolation',
      routes: [
        '/api/v2/rebac-isolation',
        '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/policies',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const parsedQuery = listQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          parsedQuery.error.issues[0]?.message ?? 'Invalid query parameters.'
        );
        return;
      }

      try {
        const policies = await repository.listByTenant(
          principal.tenantId,
          parsedQuery.data.limit
        );
        res.status(200).json({
          tenant_id: principal.tenantId,
          count: policies.length,
          policies,
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to list ReBAC policies.'
        );
      }
    }
  );

  router.get(
    '/policies/:id',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const id = getParamId(req);
      if (!id) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Valid policy id is required.');
        return;
      }

      try {
        const policy = await repository.getById(principal.tenantId, id);
        if (!policy) {
          sendError(res, 404, 'NOT_FOUND', 'ReBAC policy not found.');
          return;
        }
        res.status(200).json({ policy });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to fetch ReBAC policy.'
        );
      }
    }
  );

  router.post(
    '/policies',
    writeGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const parsedBody = createPolicySchema.safeParse(req.body);
      if (!parsedBody.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          parsedBody.error.issues[0]?.message ?? 'Invalid ReBAC policy payload.'
        );
        return;
      }

      const tuple = parsedBody.data;
      if (
        tuple.object_type === 'fitness_feature' &&
        (!['f05', 'f49', 'f61', 'f64'].includes(tuple.object_id) ||
          !['read', 'write'].includes(tuple.relation) ||
          tuple.subject_type !== 'user' ||
          !z.uuid().safeParse(tuple.subject_id).success ||
          Object.keys(tuple.caveat).length)
      ) {
        sendError(
          res,
          400,
          'INVALID_GRANT',
          'Feature grants require a direct user, a supported feature and read or write access.'
        );
        return;
      }
      const idempotencyKey = req.header('idempotency-key')?.trim() || null;
      if (idempotencyKey && idempotencyKey.length > 255) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Idempotency key too long.');
        return;
      }

      try {
        const { record, replayed } = await repository.createOrReplayPolicy({
          tenantId: principal.tenantId,
          actorId: principal.actorId,
          objectType: parsedBody.data.object_type,
          objectId: parsedBody.data.object_id,
          relation: parsedBody.data.relation,
          subjectType: parsedBody.data.subject_type,
          subjectId: parsedBody.data.subject_id,
          effect: parsedBody.data.effect,
          caveat: parsedBody.data.caveat,
          status: parsedBody.data.status,
          idempotencyKey,
        });

        const event = buildPolicyEvent(
          replayed ? 'policy.replayed' : 'policy.created',
          record
        );
        res.status(replayed ? 200 : 201).json({
          policy: record,
          replayed,
          event,
        });
      } catch (error) {
        if (error instanceof PolicyReplayConflict) {
          sendError(
            res,
            409,
            'IDEMPOTENCY_CONFLICT',
            'Key already used for a different or deleted policy.'
          );
          return;
        }
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to create ReBAC policy.'
        );
      }
    }
  );

  router.post(
    '/check',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res, true)) {
        return;
      }

      const parsedBody = checkPermissionSchema.safeParse(req.body);
      if (!parsedBody.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          parsedBody.error.issues[0]?.message ??
            'Invalid ReBAC permission check payload.'
        );
        return;
      }

      try {
        if (
          parsedBody.data.subject_id !== principal.actorId &&
          !(
            principal.authMethod === 'session' &&
            principal.actorId === principal.tenantId
          ) &&
          !principal.roles.some((role) => role === 'admin' || role === 'owner')
        ) {
          sendError(
            res,
            403,
            'FORBIDDEN_SUBJECT',
            'Only an administrator may inspect another subject.'
          );
          return;
        }
        const result = await repository.checkPermission(
          principal.tenantId,
          parsedBody.data.object_type,
          parsedBody.data.object_id,
          parsedBody.data.relation,
          parsedBody.data.subject_id
        );

        if (result.allowed) {
          const remote = await checkAuthzed(result);
          if (remote === 'unavailable') {
            resilience.recordFailure(principal.tenantId);
            sendError(
              res,
              503,
              'AUTHZED_UNAVAILABLE',
              'Policy service unavailable.',
              { allowed: false, decision: 'default_deny' }
            );
            return;
          }
          if (remote === 'deny') {
            result.allowed = false;
            result.decision = 'deny';
          }
        }
        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `tenant/${principal.tenantId}/check/${parsedBody.data.object_type}/${parsedBody.data.object_id}`,
          {
            action: 'permission.checked',
            ...result,
          }
        );

        res.status(200).json({
          ...result,
          event,
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to evaluate ReBAC permission; fail-closed active.',
          { allowed: false, decision: 'default_deny' }
        );
      }
    }
  );

  router.patch(
    '/policies/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const id = getParamId(req);
      if (!id) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Valid policy id is required.');
        return;
      }

      const parsedBody = updatePolicySchema.safeParse(req.body);
      if (!parsedBody.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          parsedBody.error.issues[0]?.message ?? 'Invalid ReBAC update payload.'
        );
        return;
      }

      try {
        if (
          (parsedBody.data.relation !== undefined &&
            !['read', 'write'].includes(parsedBody.data.relation)) ||
          Object.keys(parsedBody.data.caveat ?? {}).length > 0
        ) {
          const current = await repository.getById(principal.tenantId, id);
          if (current?.object_type === 'fitness_feature') {
            sendError(
              res,
              400,
              'INVALID_GRANT',
              'Unsupported feature relation or caveat.'
            );
            return;
          }
        }
        const updated = await repository.updateWithOptimisticLock({
          tenantId: principal.tenantId,
          id,
          expectedVersion: parsedBody.data.expected_version,
          effect: parsedBody.data.effect,
          relation: parsedBody.data.relation,
          caveat: parsedBody.data.caveat,
          status: parsedBody.data.status,
        });

        if (!updated) {
          const existing = await repository.getById(principal.tenantId, id);
          if (!existing) {
            sendError(res, 404, 'NOT_FOUND', 'ReBAC policy not found.');
            return;
          }
          sendError(
            res,
            409,
            'OPTIMISTIC_LOCK_CONFLICT',
            'Policy version conflict: expected_version does not match current version.',
            { current_version: existing.version }
          );
          return;
        }

        const event = buildPolicyEvent('policy.updated', updated);
        res.status(200).json({
          policy: updated,
          event,
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to update ReBAC policy.'
        );
      }
    }
  );

  router.delete(
    '/policies/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const id = getParamId(req);
      if (!id) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Valid policy id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(principal.tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'ReBAC policy not found.');
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `tenant/${principal.tenantId}/policy/${id}`,
          {
            action: 'policy.deleted',
            policy_id: id,
            tenant_id: principal.tenantId,
          }
        );

        res.status(200).json({
          deleted: true,
          id,
          tenant_id: principal.tenantId,
          event,
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to delete ReBAC policy.'
        );
      }
    }
  );

  router.get(
    '/policies/:id/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!enforceResilience(resilience, principal.tenantId, res)) {
        return;
      }

      const id = getParamId(req);
      if (!id) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Valid policy id is required.');
        return;
      }

      try {
        const policy = await repository.getById(principal.tenantId, id);
        if (!policy) {
          sendError(res, 404, 'NOT_FOUND', 'ReBAC policy not found.');
          return;
        }

        const cursor = req.header('last-event-id');
        const prefix = policy.id + ':';
        const latest = policy.version * 2;
        const offset = cursor?.startsWith(prefix)
          ? Number(cursor.slice(prefix.length))
          : 0;
        if (
          cursor &&
          (!cursor.startsWith(prefix) ||
            !Number.isSafeInteger(offset) ||
            offset < 1 ||
            offset > latest)
        ) {
          sendError(
            res,
            400,
            'INVALID_CURSOR',
            'Cursor does not belong to this policy version.'
          );
          return;
        }
        if (offset === latest) {
          res.status(204).end();
          return;
        }
        writeSseEvents(
          res,
          [
            {
              id: prefix + String(latest - 1),
              event: 'rebac.policy.snapshot',
              data: buildPolicyEvent('policy.snapshot', policy),
            },
            {
              id: prefix + String(latest),
              event: 'rebac.stream.complete',
              data: {
                policy_id: policy.id,
                tenant_id: policy.tenant_id,
                version: policy.version,
              },
            },
          ].slice(offset === latest - 1 ? 1 : 0)
        );
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'REBAC_STORAGE_UNAVAILABLE',
          'Unable to stream ReBAC policy.'
        );
      }
    }
  );

  return router;
}

export default createF09RebacTenantRouter();

// This feature can render independently on a partially installed workbench.
export const standaloneWorkbench = true;
