import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
import { randomUUID } from 'node:crypto';
import { createOnce } from '../../core/prod/createOnce.js';
import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  resolveValidatedSigningSecret,
  type AuthDbExecutor,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  computeHmacSha256Hex,
  computeSha256Hex,
  encryptAes256Gcm,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  F05CoachPortalRepository,
  weeklyScope,
  type F05CoachPortalRecord,
} from '../../core/coach-client/f05CoachPortalRepository.js';

export interface F05CoachPortalRouterDeps {
  repository?: F05CoachPortalRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

const portalScopes = z
  .array(
    z.enum(['workouts:read', 'nutrition:read', 'sleep:read', 'checkins:read'])
  )
  .min(1)
  .max(4);
const createPortalSchema = z.object({
  portal_name: z.string().trim().min(2).max(120),
  client_email: z.email(),
  coach_notes: z.string().trim().min(1).max(4000),
  scopes: portalScopes,
});

const updatePortalSchema = z
  .object({
    portal_name: z.string().trim().min(2).max(120).optional(),
    coach_notes: z.string().trim().min(1).max(4000).optional(),
    scopes: portalScopes.optional(),
    status: z.enum(['active', 'paused', 'revoked']).optional(),
    expected_version: z.number().int().positive(),
  })
  .refine(
    (data) =>
      data.portal_name !== undefined ||
      data.coach_notes !== undefined ||
      data.scopes !== undefined ||
      data.status !== undefined,
    { message: 'At least one mutable field must be provided.' }
  );

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error:
      details !== undefined ? { code, message, details } : { code, message },
  });
}

function extractParamId(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) {
    return (raw[0] ?? '').trim();
  }
  return (raw ?? '').trim();
}

function buildGrantSignature(
  tenantId: string,
  clientEmailHash: string,
  scopes: string[],
  secret: string
): string {
  const canonicalScopes = [...scopes].sort().join(',');
  return computeHmacSha256Hex(
    `${tenantId}:${clientEmailHash}:${canonicalScopes}`,
    secret
  );
}

function toPortalResponse(record: F05CoachPortalRecord) {
  return {
    id: record.id,
    tenant_id: record.tenantId,
    coach_actor_id: record.coachActorId,
    can_share: record.canShare,
    shared_scope: record.sharedScope,
    portal_name: record.portalName,
    client_email_hash: record.clientEmailHash,
    coach_notes_encrypted: {
      algorithm: 'aes-256-gcm' as const,
      ciphertext: record.coachNotesCiphertext,
      iv: record.coachNotesIv,
      auth_tag: record.coachNotesAuthTag,
    },
    scopes: record.scopes,
    status: record.status,
    version: record.version,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function createF05CoachPortalRouter(
  deps: F05CoachPortalRouterDeps = {}
): Router {
  const router = Router();
  const repository = deps.repository ?? new F05CoachPortalRepository();
  const resilience = deps.resilience ?? new TenantResilienceController();

  const writeGuard = createProdAuthGuard({
    requiredRoles: ['coach', 'admin', 'owner'],
    requireWriteAccess: true,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const readGuard = createProdAuthGuard({
    requiredRoles: ['member'],
    requireWriteAccess: false,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const handleCreatePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId, actorId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Coach-client portal service is temporarily degraded for this tenant.'
      );
      return;
    }

    const parsed = createPortalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid coach-client portal payload.',
        parsed.error.issues
      );
      return;
    }

    const idempotencyKey =
      req.header('idempotency-key')?.trim() || randomUUID();

    try {
      const secret = resolveValidatedSigningSecret(deps.signingSecret);
      const normalizedEmail = parsed.data.client_email.trim().toLowerCase();
      const clientEmailHash = computeSha256Hex(normalizedEmail);
      const encryptedNotes = encryptAes256Gcm(parsed.data.coach_notes, secret);
      const uniqueScopes = Array.from(new Set(parsed.data.scopes));
      const grantSignature = buildGrantSignature(
        tenantId,
        clientEmailHash,
        uniqueScopes,
        secret
      );

      const digest = computeHmacSha256Hex(
        JSON.stringify([
          actorId,
          tenantId,
          normalizedEmail,
          parsed.data.portal_name,
          parsed.data.coach_notes,
          uniqueScopes,
        ]),
        secret
      );
      if (idempotencyKey.length > 255) {
        res.status(400).json({
          error: {
            code: 'INVALID_IDEMPOTENCY_KEY',
            message: 'Key exceeds 255 characters.',
          },
        });
        return;
      }
      const { record: created, replayed } = await createOnce(
        'r14_f05_coach_client_portals_tenant_idem_uq',
        () =>
          repository.createPortal({
            createDigest: digest,
            tenantId,
            coachActorId: actorId,
            portalName: parsed.data.portal_name,
            clientEmailHash,
            coachNotesCiphertext: encryptedNotes.ciphertext,
            coachNotesIv: encryptedNotes.iv,
            coachNotesAuthTag: encryptedNotes.authTag,
            grantSignature,
            scopes: uniqueScopes,
            idempotencyKey,
          }),
        () => repository.findByIdempotencyKey(tenantId, idempotencyKey, digest)
      );
      if (!created) {
        res.status(409).json({
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Key belongs to a different or deleted record.',
          },
        });
        return;
      }

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.created',
        '/api/v2/r14/f05/portals',
        created.id,
        {
          portal_id: created.id,
          tenant_id: created.tenantId,
          client_email_hash: created.clientEmailHash,
          scopes: created.scopes,
          version: created.version,
        }
      );

      res.status(replayed ? 200 : 201).json({
        portal: toPortalResponse(created),
        grant_signature:
          created.status === 'active' ? created.grantSignature : null,
        event,
        idempotent_replay: replayed,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to create coach-client portal.'
      );
    }
  };

  const handleListPortals: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    try {
      const portals = await repository.listPortals(tenantId);
      res.status(200).json({
        portals: portals.map(toPortalResponse),
        count: portals.length,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to list coach-client portals.'
      );
    }
  };

  const handleGetPortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    try {
      const portal = await repository.getPortalById(tenantId, portalId);
      if (!portal) {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }
      res.status(200).json({ portal: toPortalResponse(portal) });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to load coach-client portal.'
      );
    }
  };

  const handleUpdatePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    const parsed = updatePortalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid coach-client portal update payload.',
        parsed.error.issues
      );
      return;
    }

    try {
      let coachNotesCiphertext: string | undefined;
      let coachNotesIv: string | undefined;
      let coachNotesAuthTag: string | undefined;
      let uniqueScopes: string[] | undefined;
      let grantSignature: string | undefined;

      if (
        parsed.data.coach_notes !== undefined ||
        parsed.data.scopes !== undefined
      ) {
        const secret = resolveValidatedSigningSecret(deps.signingSecret);
        if (parsed.data.coach_notes !== undefined) {
          const encrypted = encryptAes256Gcm(parsed.data.coach_notes, secret);
          coachNotesCiphertext = encrypted.ciphertext;
          coachNotesIv = encrypted.iv;
          coachNotesAuthTag = encrypted.authTag;
        }
        if (parsed.data.scopes !== undefined) {
          uniqueScopes = Array.from(new Set(parsed.data.scopes));
          const current = await repository.getPortalById(tenantId, portalId);
          if (!current) {
            sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
            return;
          }
          grantSignature = buildGrantSignature(
            tenantId,
            current.clientEmailHash,
            uniqueScopes,
            secret
          );
        }
      }

      const result = await repository.updatePortal({
        tenantId,
        portalId,
        expectedVersion: parsed.data.expected_version,
        portalName: parsed.data.portal_name,
        coachNotesCiphertext,
        coachNotesIv,
        coachNotesAuthTag,
        grantSignature,
        scopes: uniqueScopes,
        status: parsed.data.status,
      });

      if (result === 'CONFLICT') {
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Portal version conflict; refresh and retry with latest expected_version.'
        );
        return;
      }

      if (result === 'NOT_FOUND') {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.updated',
        '/api/v2/r14/f05/portals',
        result.id,
        {
          portal_id: result.id,
          tenant_id: result.tenantId,
          scopes: result.scopes,
          status: result.status,
          version: result.version,
        }
      );

      res.status(200).json({
        portal: toPortalResponse(result),
        grant_signature:
          result.status === 'active' ? result.grantSignature : null,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to update coach-client portal.'
      );
    }
  };

  const handleDeletePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    try {
      const deleted = await repository.deletePortalCascade(tenantId, portalId);
      if (!deleted) {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.deleted',
        '/api/v2/r14/f05/portals',
        portalId,
        {
          portal_id: portalId,
          tenant_id: tenantId,
          cascaded_policies: true,
        }
      );

      res.status(200).json({
        deleted: true,
        portal_id: portalId,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to delete coach-client portal.'
      );
    }
  };

  const handleStream: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal stream.'
      );
      return;
    }

    try {
      const portals = await repository.listPortals(tenantId);
      streamSnapshot(
        req,
        res,
        'f05',
        [
          portals.map((p) => [p.id, p.version, p.status]),
          resilience.isTenantDegraded(tenantId),
          resilience.isCircuitOpen(tenantId),
        ],
        [
          {
            event: 'portal.snapshot',
            data: {
              tenant_id: tenantId,
              count: portals.length,
              portals: portals.map(toPortalResponse),
            },
          },
          {
            event: 'portal.heartbeat',
            data: {
              tenant_id: tenantId,
              degraded: resilience.isTenantDegraded(tenantId),
              circuit_open: resilience.isCircuitOpen(tenantId),
              timestamp: new Date().toISOString(),
            },
          },
        ]
      );
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to stream coach-client portals.'
      );
    }
  };

  const handleHealthz: RequestHandler = (
    req: AuthenticatedProdRequest,
    res: Response
  ): void => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;
    const degraded = resilience.isTenantDegraded(tenantId);
    const circuitOpen = resilience.isCircuitOpen(tenantId);
    res.status(200).json({
      status: degraded || circuitOpen ? 'degraded' : 'ok',
      feature: 'r14-f05-coach-client-portals',
      tenant_id: tenantId,
      degraded,
      circuit_open: circuitOpen,
      timestamp: new Date().toISOString(),
    });
  };

  router.post(
    '/portals/:id/share',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const p = req.prodPrincipal;
      if (
        !p ||
        p.actorId !== p.tenantId ||
        p.authMethod !== 'session' ||
        p.apiKeyReadOnly
      ) {
        sendError(
          res,
          403,
          'CLIENT_REQUIRED',
          'Only the client can share a report.'
        );
        return;
      }
      const id = z.uuid().safeParse(req.params.id);
      const data = z
        .object({
          scope: weeklyScope.nullable(),
          expected_version: z.number().int().positive(),
        })
        .strict()
        .safeParse(req.body);
      if (!id.success || !data.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Invalid sharing request.');
        return;
      }
      try {
        const updated = await repository.shareWeek(
          p.tenantId,
          id.data,
          data.data.expected_version,
          data.data.scope,
          resolveValidatedSigningSecret(deps.signingSecret)
        );
        if (updated === 'CONFLICT') {
          sendError(res, 409, 'VERSION_CONFLICT', 'Refresh the portal.');
          return;
        }
        if (updated === 'NOT_FOUND') {
          sendError(
            res,
            404,
            'NOT_FOUND',
            'Active portal or permission unavailable.'
          );
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ portal: toPortalResponse(updated) });
      } catch {
        sendError(res, 503, 'SHARING_UNAVAILABLE', 'Unable to update sharing.');
      }
    }
  );
  router.get(
    '/portals/:id/share',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal || principal.authMethod !== 'session') {
        sendError(res, 403, 'SESSION_REQUIRED', 'Sign in to view a report.');
        return;
      }
      const scope = weeklyScope.safeParse(req.query.scope),
        id = z.uuid().safeParse(req.params.id);
      if (!id.success || !scope.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Invalid scope or portal.');
        return;
      }
      try {
        const report = await repository.readWeek(
          principal.tenantId,
          id.data,
          scope.data,
          resolveValidatedSigningSecret(deps.signingSecret)
        );
        if (!report) {
          sendError(res, 404, 'NOT_FOUND', 'No shared report.');
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ report });
      } catch {
        sendError(
          res,
          503,
          'SHARING_UNAVAILABLE',
          'Unable to read the report.'
        );
      }
    }
  );
  router.get('/healthz', readGuard, handleHealthz);
  router.get('/stream', readGuard, handleStream);

  router.post('/portals', writeGuard, handleCreatePortal);
  router.post('/', writeGuard, handleCreatePortal);

  router.get('/portals', readGuard, handleListPortals);
  router.get('/', readGuard, handleListPortals);

  router.get('/portals/:id', readGuard, handleGetPortal);
  router.patch('/portals/:id', writeGuard, handleUpdatePortal);
  router.delete('/portals/:id', writeGuard, handleDeletePortal);

  router.get('/:id', readGuard, handleGetPortal);
  router.patch('/:id', writeGuard, handleUpdatePortal);
  router.delete('/:id', writeGuard, handleDeletePortal);

  return router;
}

export default createF05CoachPortalRouter();

// This feature can render independently on a partially installed workbench.
export const standaloneWorkbench = true;
