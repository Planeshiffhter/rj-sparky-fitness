import { verifyWearableBody } from '../../core/apple/wearableBody.js';

import { createOnce } from '../../core/prod/createOnce.js';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  type AuthDbExecutor,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  computeSha256Hex,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F03WearableSyncRepository,
  type WearableProvider,
} from '../../core/apple/f03WearableSyncRepository.js';

const WEARABLE_PROVIDERS = ['apple_health', 'garmin', 'oura', 'whoop'] as const;

const WEARABLE_STATUSES = ['queued', 'syncing', 'completed', 'failed'] as const;

const createSyncJobSchema = z.object({
  provider: z.enum(WEARABLE_PROVIDERS),
  device_id: z.string().trim().min(1).max(128).default('default'),
  sync_cursor: z.string().trim().min(1).max(255),
  records_ingested: z.number().int().min(0).max(10_000_000),
  webhook_signature: z.string().trim().min(1).max(255).optional(),
  status: z.enum(WEARABLE_STATUSES).optional(),
});

const updateSyncJobSchema = z
  .object({
    expected_version: z.number().int().min(1),
    sync_cursor: z.string().trim().min(1).max(255).optional(),
    records_ingested: z.number().int().min(0).max(10_000_000).optional(),
    status: z.enum(WEARABLE_STATUSES).optional(),
  })
  .refine(
    (data) =>
      data.sync_cursor !== undefined ||
      data.records_ingested !== undefined ||
      data.status !== undefined,
    {
      message:
        'At least one of sync_cursor, records_ingested, or status must be provided.',
    }
  );

const degradedModeSchema = z.object({
  degraded: z.boolean(),
});

const providerQuerySchema = z.enum(WEARABLE_PROVIDERS);

const CLOUD_EVENT_TYPE = 'com.sparkyfitness.r14.f03.wearable.synced';
const CLOUD_EVENT_SOURCE = '/api/v2/f03/wearable-sync';

export interface F03WearableSyncRouterDeps {
  repository?: F03WearableSyncRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

export { captureWearableBody } from '../../core/apple/wearableBody.js';
function measureLatencyMs(startedAt: number): number {
  return Math.max(0, Number((performance.now() - startedAt).toFixed(2)));
}

function getParamId(req: AuthenticatedProdRequest): string {
  const raw = req.params.id;
  return typeof raw === 'string' ? raw.trim() : '';
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.setHeader('Cache-Control', 'no-store');
  const errorPayload: Record<string, unknown> = { code, message };
  if (details !== undefined) {
    errorPayload.details = details;
  }
  res.status(status).json({ error: errorPayload });
}

export function createF03WearableSyncRouter(
  deps?: F03WearableSyncRouterDeps
): Router {
  const router = Router();
  const repository = deps?.repository ?? new F03WearableSyncRepository();
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

  const handleCreateSync = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant wearable sync rate limit exceeded.'
      );
      return;
    }

    const parsed = createSyncJobSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid wearable sync payload.',
        parsed.error.issues
      );
      return;
    }

    const { provider, device_id, sync_cursor, records_ingested, status } =
      parsed.data;
    const webhookVerified = verifyWearableBody(
      req,
      principal.tenantId,
      deps?.signingSecret
    );
    if (!webhookVerified) {
      sendError(
        res,
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'A signature over the original callback body is required.'
      );
      return;
    }
    const rawIdempotencyKey = req.header('idempotency-key')?.trim();
    const idempotencyKey =
      rawIdempotencyKey && rawIdempotencyKey.length > 0
        ? rawIdempotencyKey
        : computeSha256Hex({
            tenant_id: principal.tenantId,
            provider,
            device_id,
            sync_cursor,
          });

    try {
      const auditChecksum = computeSha256Hex({
        tenant_id: principal.tenantId,
        actor_id: principal.actorId,
        provider,
        device_id,
        sync_cursor,
        records_ingested,
        webhook_verified: webhookVerified,
        status: status ?? 'completed',
        idempotency_key: idempotencyKey,
      });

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
        'r14_f03_wearable_sync_jobs_tenant_idem_uq',
        () =>
          repository.createJob({
            tenantId: principal.tenantId,
            actorId: principal.actorId,
            provider,
            deviceId: device_id,
            syncCursor: sync_cursor,
            recordsIngested: records_ingested,
            status: status ?? 'completed',
            webhookVerified,
            idempotencyKey,
            auditChecksum,
          }),
        () =>
          repository.findByIdempotencyKey(
            principal.tenantId,
            idempotencyKey,
            auditChecksum
          )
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
        CLOUD_EVENT_TYPE,
        CLOUD_EVENT_SOURCE,
        `wearable-sync/${created.id}`,
        {
          job: created,
          tenant_id: principal.tenantId,
          provider: created.provider,
          records_ingested: created.records_ingested,
          audit_checksum: created.audit_checksum,
          idempotent_replay: replayed,
        }
      );

      res.status(replayed ? 200 : 201).json({
        job: created,
        event,
        idempotent_replay: replayed,
        degraded_mode: resilience.isTenantDegraded(principal.tenantId),
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'PERSISTENCE_ERROR',
        'Unable to persist wearable sync job.'
      );
    }
  };

  const handleListJobs = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    const rawProvider = req.query.provider;
    let providerFilter: WearableProvider | undefined;
    if (typeof rawProvider === 'string' && rawProvider.trim().length > 0) {
      const parsedProvider = providerQuerySchema.safeParse(rawProvider.trim());
      if (!parsedProvider.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid wearable provider filter.',
          parsedProvider.error.issues
        );
        return;
      }
      providerFilter = parsedProvider.data;
    }

    try {
      const jobs = await repository.listJobs(principal.tenantId, {
        provider: providerFilter,
      });
      res.status(200).json({
        jobs,
        count: jobs.length,
        degraded_mode: resilience.isTenantDegraded(principal.tenantId),
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'PERSISTENCE_ERROR',
        'Unable to list wearable sync jobs.'
      );
    }
  };

  const handleGetJob = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    const id = getParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Job id is required.');
      return;
    }

    try {
      const job = await repository.getJobById(principal.tenantId, id);
      if (!job) {
        sendError(res, 404, 'NOT_FOUND', 'Wearable sync job not found.');
        return;
      }
      res.status(200).json({
        job,
        degraded_mode: resilience.isTenantDegraded(principal.tenantId),
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'PERSISTENCE_ERROR',
        'Unable to load wearable sync job.'
      );
    }
  };

  const handleUpdateJob = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant wearable sync rate limit exceeded.'
      );
      return;
    }

    const id = getParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Job id is required.');
      return;
    }

    const parsed = updateSyncJobSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid wearable sync update payload.',
        parsed.error.issues
      );
      return;
    }

    if (!verifyWearableBody(req, principal.tenantId, deps?.signingSecret, id)) {
      sendError(
        res,
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'Signed update required.'
      );
      return;
    }
    const auditChecksum = computeSha256Hex({
      tenant_id: principal.tenantId,
      actor_id: principal.actorId,
      id,
      expected_version: parsed.data.expected_version,
      sync_cursor: parsed.data.sync_cursor ?? null,
      records_ingested: parsed.data.records_ingested ?? null,
      status: parsed.data.status ?? null,
    });

    try {
      const updated = await repository.updateJob({
        tenantId: principal.tenantId,
        id,
        expectedVersion: parsed.data.expected_version,
        syncCursor: parsed.data.sync_cursor,
        recordsIngested: parsed.data.records_ingested,
        status: parsed.data.status,
        auditChecksum,
      });

      if (updated === 'NOT_FOUND') {
        sendError(res, 404, 'NOT_FOUND', 'Wearable sync job not found.');
        return;
      }
      if (updated === 'CONFLICT') {
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Wearable sync job version conflict.'
        );
        return;
      }

      res.status(200).json({
        job: updated,
        degraded_mode: resilience.isTenantDegraded(principal.tenantId),
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'PERSISTENCE_ERROR',
        'Unable to update wearable sync job.'
      );
    }
  };

  const handleDeleteJob = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant wearable sync rate limit exceeded.'
      );
      return;
    }

    const id = getParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Job id is required.');
      return;
    }

    try {
      const deleted = await repository.softDeleteJob(principal.tenantId, id);
      if (!deleted) {
        sendError(res, 404, 'NOT_FOUND', 'Wearable sync job not found.');
        return;
      }
      res.status(200).json({
        deleted: true,
        job: deleted,
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'PERSISTENCE_ERROR',
        'Unable to delete wearable sync job.'
      );
    }
  };

  // Static routes first so they are never shadowed by /:id
  router.get('/healthz', readGuard, (req: AuthenticatedProdRequest, res) => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const degraded = resilience.isTenantDegraded(principal.tenantId);
    const circuitOpen = resilience.isCircuitOpen(principal.tenantId);
    res.status(200).json({
      status: degraded || circuitOpen ? 'degraded' : 'ok',
      feature: 'r14-f03-wearable-sync',
      tenant_id: principal.tenantId,
      degraded_mode: degraded,
      circuit_open: circuitOpen,
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      try {
        const jobs = await repository.listJobs(principal.tenantId);
        const events: { event: string; data: unknown }[] = [
          {
            event: 'health',
            data: {
              tenant_id: principal.tenantId,
              degraded_mode: resilience.isTenantDegraded(principal.tenantId),
              circuit_open: resilience.isCircuitOpen(principal.tenantId),
            },
          },
          ...jobs.map((job) => ({
            event: 'wearable_sync_job',
            data: buildCloudEvent(
              CLOUD_EVENT_TYPE,
              CLOUD_EVENT_SOURCE,
              `wearable-sync/${job.id}`,
              {
                job,
                tenant_id: principal.tenantId,
              }
            ),
          })),
        ];
        writeSseEvents(res, events);
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Unable to stream wearable sync jobs.'
        );
      }
    }
  );

  router.post(
    '/degraded-mode',
    createProdAuthGuard({
      requiredRoles: ['admin'],
      requireWriteAccess: true,
      signingSecret: deps?.signingSecret,
      dbExecutor: deps?.authDbExecutor,
    }),
    (req: AuthenticatedProdRequest, res: Response) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      const parsed = degradedModeSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid degraded-mode payload.',
          parsed.error.issues
        );
        return;
      }
      resilience.setTenantDegraded(principal.tenantId, parsed.data.degraded);
      res.status(200).json({
        tenant_id: principal.tenantId,
        degraded_mode: resilience.isTenantDegraded(principal.tenantId),
        circuit_open: resilience.isCircuitOpen(principal.tenantId),
      });
    }
  );

  router.post('/', writeGuard, handleCreateSync);
  router.post('/sync', writeGuard, handleCreateSync);

  router.get('/', readGuard, handleListJobs);
  router.get('/jobs', readGuard, handleListJobs);

  router.get('/jobs/:id', readGuard, handleGetJob);
  router.patch('/jobs/:id', writeGuard, handleUpdateJob);
  router.delete('/jobs/:id', writeGuard, handleDeleteJob);

  router.get('/:id', readGuard, handleGetJob);
  router.patch('/:id', writeGuard, handleUpdateJob);
  router.delete('/:id', writeGuard, handleDeleteJob);

  return router;
}

export default createF03WearableSyncRouter();
