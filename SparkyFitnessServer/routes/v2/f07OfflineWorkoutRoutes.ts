import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F07OfflineWorkoutRepository,
  type OfflineWorkoutSyncRow,
} from '../../core/offline-first/f07OfflineWorkoutRepository.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';

const SYNC_STATUSES = [
  'queued',
  'syncing',
  'synced',
  'conflict',
  'failed',
] as const;

const CONFLICT_STRATEGIES = [
  'client_wins',
  'server_wins',
  'merged',
  'manual',
] as const;

const workoutSetSchema = z.object({
  exercise_key: z.string().trim().min(1).max(120),
  exercise_name: z.string().trim().min(1).max(160),
  reps: z.number().int().min(0).max(1000),
  weight_kg: z.number().min(0).max(2000),
  rpe: z.number().min(1).max(10).optional(),
  completed: z.boolean(),
});

const offlinePayloadSchema = z.object({
  duration_seconds: z.number().int().min(0).max(86_400),
  notes: z.string().trim().max(2000).optional(),
  sets: z.array(workoutSetSchema).min(1).max(200),
});

const createSyncJobSchema = z.object({
  device_id: z.string().trim().min(1).max(128),
  workout_name: z.string().trim().min(1).max(160),
  offline_payload: offlinePayloadSchema,
  client_sequence: z.number().int().min(0).max(1_000_000_000),
  sync_status: z.enum(SYNC_STATUSES).optional(),
  conflict_resolution: z.enum(CONFLICT_STRATEGIES).optional(),
  recorded_at: z.iso.datetime().optional(),
});

const updateSyncJobSchema = z
  .object({
    expected_version: z.number().int().min(1),
    workout_name: z.string().trim().min(1).max(160).optional(),
    offline_payload: offlinePayloadSchema.optional(),
    client_sequence: z.number().int().min(0).max(1_000_000_000).optional(),
    sync_status: z.enum(SYNC_STATUSES).optional(),
    conflict_resolution: z.enum(CONFLICT_STRATEGIES).optional(),
  })
  .refine(
    (data) =>
      data.workout_name !== undefined ||
      data.offline_payload !== undefined ||
      data.client_sequence !== undefined ||
      data.sync_status !== undefined ||
      data.conflict_resolution !== undefined,
    {
      message:
        'At least one mutable field must be supplied alongside expected_version.',
    }
  );

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.offline_first_mobile_workout_mode.v1';
const CLOUD_EVENT_SOURCE = '/api/v2/offline-workouts';

export interface F07OfflineWorkoutRouterDeps {
  repository?: F07OfflineWorkoutRepository;
  authOptions?: ProdAuthGuardOptions;
  resilience?: TenantResilienceController;
}

function measureLatencyMs(startNs: bigint): number {
  const diffNs = process.hrtime.bigint() - startNs;
  return Number((Number(diffNs) / 1_000_000).toFixed(3));
}

function extractParamId(req: AuthenticatedProdRequest): string {
  const raw = req.params.id;
  if (Array.isArray(raw)) {
    return raw[0]?.trim() ?? '';
  }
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
  const errorBody: Record<string, unknown> = { code, message };
  if (details !== undefined) {
    errorBody.details = details;
  }
  res.status(status).json({ error: errorBody });
}

function buildSyncCloudEvent(
  item: OfflineWorkoutSyncRow,
  action: 'created' | 'replayed' | 'updated' | 'deleted' | 'streamed'
) {
  return buildCloudEvent(
    CLOUD_EVENT_TYPE,
    CLOUD_EVENT_SOURCE,
    `sync-jobs/${item.id}`,
    {
      action,
      sync_job_id: item.id,
      tenant_id: item.tenant_id,
      device_id: item.device_id,
      workout_name: item.workout_name,
      sync_status: item.sync_status,
      client_sequence: item.client_sequence,
      version: item.version,
      audit_checksum: item.audit_checksum,
    }
  );
}

export function createF07OfflineWorkoutRouter(
  deps?: F07OfflineWorkoutRouterDeps
): Router {
  const router = Router();
  const repository = deps?.repository ?? new F07OfflineWorkoutRepository();
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['member'],
    requireWriteAccess: true,
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'r14-f07-offline-first-mobile-workout-mode',
      table: 'public.r14_f07_offline_workout_sync',
      routes: [
        '/api/v2/offline-workouts',
        '/api/v2/rj_sparky_fitness/offline-first-mobile-workout-mode',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/sync-jobs',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const startNs = process.hrtime.bigint();
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      const parsedQuery = listQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid query parameters.',
          parsedQuery.error.issues
        );
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        res.status(200).json({
          items: [],
          count: 0,
          degraded_mode: true,
          circuit_open: true,
          fallback: true,
          latency_ms: measureLatencyMs(startNs),
        });
        return;
      }

      try {
        const items = await repository.listByTenant(
          principal.tenantId,
          parsedQuery.data.limit ?? 50
        );
        res.status(200).json({
          items,
          count: items.length,
          degraded_mode: resilience.isTenantDegraded(principal.tenantId),
          circuit_open: false,
          latency_ms: measureLatencyMs(startNs),
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Failed to list offline workout sync jobs.'
        );
      }
    }
  );

  router.get(
    '/sync-jobs/:id/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      const id = extractParamId(req);
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Sync job ID is required.');
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        writeSseEvents(res, [
          {
            event: 'sync.degraded',
            data: {
              sync_job_id: id,
              tenant_id: principal.tenantId,
              degraded_mode: true,
              circuit_open: true,
              progress_pct: 0,
            },
          },
        ]);
        return;
      }

      try {
        const item = await repository.getById(principal.tenantId, id);
        if (!item) {
          sendError(
            res,
            404,
            'NOT_FOUND',
            'Offline workout sync job not found.'
          );
          return;
        }

        const progressPct =
          item.sync_status === 'synced'
            ? 100
            : item.sync_status === 'syncing'
              ? 50
              : 10;

        writeSseEvents(res, [
          {
            event: 'sync.progress',
            data: {
              sync_job_id: item.id,
              tenant_id: item.tenant_id,
              sync_status: item.sync_status,
              version: item.version,
              progress_pct: progressPct,
              sets_count: item.offline_payload.sets.length,
            },
          },
          {
            event: 'sync.cloudevent',
            data: buildSyncCloudEvent(item, 'streamed'),
          },
          {
            event: 'sync.complete',
            data: {
              sync_job_id: item.id,
              audit_checksum: item.audit_checksum,
              degraded_mode: resilience.isTenantDegraded(principal.tenantId),
            },
          },
        ]);
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'STREAM_ERROR',
          'Failed to stream offline workout sync job progress.'
        );
      }
    }
  );

  router.get(
    '/sync-jobs/:id',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const startNs = process.hrtime.bigint();
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      const id = extractParamId(req);
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Sync job ID is required.');
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        sendError(
          res,
          503,
          'CIRCUIT_OPEN',
          'Offline workout sync service is temporarily degraded for tenant.'
        );
        return;
      }

      try {
        const item = await repository.getById(principal.tenantId, id);
        if (!item) {
          sendError(
            res,
            404,
            'NOT_FOUND',
            'Offline workout sync job not found.'
          );
          return;
        }
        res.status(200).json({
          item,
          degraded_mode: resilience.isTenantDegraded(principal.tenantId),
          latency_ms: measureLatencyMs(startNs),
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Failed to fetch offline workout sync job.'
        );
      }
    }
  );

  router.post(
    '/sync-jobs',
    writeGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const startNs = process.hrtime.bigint();
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        sendError(
          res,
          503,
          'CIRCUIT_OPEN',
          'Offline workout sync service is temporarily degraded for tenant.'
        );
        return;
      }

      const parsed = createSyncJobSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid offline workout sync payload.',
          parsed.error.issues
        );
        return;
      }

      const rawIdemKey = req.header('idempotency-key');
      const idempotencyKey =
        rawIdemKey && rawIdemKey.trim().length > 0 ? rawIdemKey.trim() : null;

      try {
        const { item, idempotentReplay } = await repository.createOrReplaySync({
          tenantId: principal.tenantId,
          actorId: principal.actorId,
          deviceId: parsed.data.device_id,
          workoutName: parsed.data.workout_name,
          offlinePayload: parsed.data.offline_payload,
          clientSequence: parsed.data.client_sequence,
          syncStatus: parsed.data.sync_status,
          conflictResolution: parsed.data.conflict_resolution,
          recordedAt: parsed.data.recorded_at ?? new Date().toISOString(),
          idempotencyKey,
        });

        const cloudEvent = buildSyncCloudEvent(
          item,
          idempotentReplay ? 'replayed' : 'created'
        );

        res.status(idempotentReplay ? 200 : 201).json({
          item,
          idempotent_replay: idempotentReplay,
          audit_checksum: item.audit_checksum,
          cloud_event: cloudEvent,
          degraded_mode: resilience.isTenantDegraded(principal.tenantId),
          latency_ms: measureLatencyMs(startNs),
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Failed to create offline workout sync job.'
        );
      }
    }
  );

  router.patch(
    '/sync-jobs/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const startNs = process.hrtime.bigint();
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        sendError(
          res,
          503,
          'CIRCUIT_OPEN',
          'Offline workout sync service is temporarily degraded for tenant.'
        );
        return;
      }

      const id = extractParamId(req);
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Sync job ID is required.');
        return;
      }

      const parsed = updateSyncJobSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid offline workout sync update payload.',
          parsed.error.issues
        );
        return;
      }

      try {
        const updated = await repository.updateWithOptimisticLock({
          id,
          tenantId: principal.tenantId,
          actorId: principal.actorId,
          expectedVersion: parsed.data.expected_version,
          workoutName: parsed.data.workout_name,
          offlinePayload: parsed.data.offline_payload,
          clientSequence: parsed.data.client_sequence,
          syncStatus: parsed.data.sync_status,
          conflictResolution: parsed.data.conflict_resolution,
        });

        if (!updated) {
          const existing = await repository.getById(principal.tenantId, id);
          if (!existing) {
            sendError(
              res,
              404,
              'NOT_FOUND',
              'Offline workout sync job not found.'
            );
            return;
          }
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Offline workout sync job version conflict; refresh and retry.'
          );
          return;
        }

        const cloudEvent = buildSyncCloudEvent(updated, 'updated');
        res.status(200).json({
          item: updated,
          audit_checksum: updated.audit_checksum,
          cloud_event: cloudEvent,
          degraded_mode: resilience.isTenantDegraded(principal.tenantId),
          latency_ms: measureLatencyMs(startNs),
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Failed to update offline workout sync job.'
        );
      }
    }
  );

  router.delete(
    '/sync-jobs/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res: Response) => {
      const startNs = process.hrtime.bigint();
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }

      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }

      if (resilience.isCircuitOpen(principal.tenantId)) {
        sendError(
          res,
          503,
          'CIRCUIT_OPEN',
          'Offline workout sync service is temporarily degraded for tenant.'
        );
        return;
      }

      const id = extractParamId(req);
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Sync job ID is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(principal.tenantId, id);
        if (!deleted) {
          sendError(
            res,
            404,
            'NOT_FOUND',
            'Offline workout sync job not found.'
          );
          return;
        }

        const cloudEvent = buildSyncCloudEvent(deleted, 'deleted');
        res.status(200).json({
          deleted: true,
          item: deleted,
          cloud_event: cloudEvent,
          latency_ms: measureLatencyMs(startNs),
        });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          500,
          'PERSISTENCE_ERROR',
          'Failed to delete offline workout sync job.'
        );
      }
    }
  );

  return router;
}

export default createF07OfflineWorkoutRouter();
