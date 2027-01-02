import { randomUUID } from 'node:crypto';
import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  type AuthDbExecutor,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  F04BiometricReadinessRepository,
  NightConflict,
} from '../../core/biometric/f04BiometricReadinessRepository.js';

const EVENT_SOURCE = '/api/v2/biometric-readiness';
const EVENT_TYPE_COMPUTED =
  'com.vitatalent.r14.biometric_recovery_sleep_readiness.v1';

export const standaloneWorkbench = true;
const inputs = z.strictObject({
  hrv_ms: z.number().min(10).max(250).multipleOf(0.01),
  resting_hr_bpm: z.number().min(30).max(140).multipleOf(0.01),
  sleep_hours: z.number().min(0).max(24).multipleOf(0.01),
  notes: z.string().trim().max(1000).nullable().optional(),
});
const CreateScoreSchema = inputs.extend({
  recorded_date: z.iso
    .date()
    .refine(
      (day) => day >= '1900-01-01' && Date.parse(day) < Date.now() + 86400000
    ),
  device_id: z.string().trim().min(1).max(128).default('manual'),
});
const UpdateScoreSchema = inputs
  .partial()
  .extend({ expected_version: z.int().positive() })
  .refine((value) => Object.keys(value).length > 1);

function measureLatencyMs(startedAt: number) {
  return Math.round(performance.now() - startedAt);
}
function extractParamId(req: AuthenticatedProdRequest): string | null {
  const raw = req.params.id;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!z.uuid().safeParse(value).success || !value) {
    return null;
  }
  return value.trim();
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.setHeader('Cache-Control', 'no-store');
  if (details !== undefined) {
    res.status(status).json({ error: { code, message, details } });
    return;
  }
  res.status(status).json({ error: { code, message } });
}

export interface F04BiometricReadinessRouterDeps {
  repository?: F04BiometricReadinessRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

export function createF04BiometricReadinessRouter(
  deps?: F04BiometricReadinessRouterDeps
): Router {
  const router = Router();
  const repository = deps?.repository ?? new F04BiometricReadinessRepository();
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

  router.get(
    '/sleep-sample',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const params = z
        .strictObject({
          provider: z.enum(['garmin', 'apple_health', 'oura', 'whoop']),
          device_id: z.string().trim().min(1).max(128),
          day: z.iso.date(),
          zone: z
            .string()
            .min(1)
            .max(80)
            .refine((zone) => {
              try {
                new Intl.DateTimeFormat('en', { timeZone: zone });
                return true;
              } catch {
                return false;
              }
            }),
        })
        .safeParse(req.query);
      if (!params.success)
        return sendError(
          res,
          400,
          'INVALID_DEVICE_DAY',
          'Select a provider, device, wake date and time zone.'
        );
      const principal = req.prodPrincipal!;
      if (principal.actorId !== principal.tenantId)
        return sendError(
          res,
          403,
          'OWNER_ONLY',
          'Only the device owner can import sleep.'
        );
      try {
        const sample = await repository.sleepSample(
          principal.tenantId,
          params.data
        );
        if (!sample)
          return sendError(
            res,
            404,
            'ABSENT',
            'No signed sample for this night.'
          );
        res.json(sample);
      } catch {
        sendError(res, 503, 'UNAVAILABLE', 'Sleep samples unavailable.');
      }
    }
  );
  const handleHealthz = (
    req: AuthenticatedProdRequest,
    res: Response
  ): void => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const circuitOpen = resilience.isCircuitOpen(principal.tenantId);
    const degraded = resilience.isTenantDegraded(principal.tenantId);
    res.status(200).json({
      status: circuitOpen || degraded ? 'degraded' : 'ok',
      feature: 'R14-F04',
      tenant_id: principal.tenantId,
      circuit_open: circuitOpen,
      degraded,
      timestamp: new Date().toISOString(),
    });
  };

  const handleStream = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    try {
      const scores = await repository.listScores(principal.tenantId, 20);
      const events = [
        {
          event: 'readiness.snapshot',
          data: buildCloudEvent(
            'com.sparkyfitness.r14.f04.readiness.snapshot',
            EVENT_SOURCE,
            principal.tenantId,
            {
              tenant_id: principal.tenantId,
              count: scores.length,
              scores,
            }
          ),
        },
        {
          event: 'readiness.heartbeat',
          data: {
            tenant_id: principal.tenantId,
            circuit_open: resilience.isCircuitOpen(principal.tenantId),
            timestamp: new Date().toISOString(),
          },
        },
      ];
      streamSnapshot(
        req,
        res,
        'f04',
        [
          scores.map((s) => [s.id, s.version]),
          resilience.isCircuitOpen(principal.tenantId),
        ],
        events
      );
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to stream biometric readiness events.'
      );
    }
  };

  const handleCreateScore = async (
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
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    if (resilience.isTenantDegraded(principal.tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Biometric readiness service is temporarily degraded for this tenant.'
      );
      return;
    }

    const parsed = CreateScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid biometric readiness payload.',
        parsed.error.issues
      );
      return;
    }

    const key = req.header('idempotency-key')?.trim() ?? randomUUID();
    if (!key.length || key.length > 255) {
      sendError(res, 400, 'INVALID_KEY', 'Invalid idempotency key.');
      return;
    }
    try {
      const { record: created, replayed } = await repository.createScore(
        principal.tenantId,
        principal.actorId,
        parsed.data,
        key
      );
      const serverLatencyMs = measureLatencyMs(startedAt);
      const event = buildCloudEvent(
        EVENT_TYPE_COMPUTED,
        EVENT_SOURCE,
        created.id,
        {
          id: created.id,
          tenant_id: created.tenant_id,
          readiness_score: created.readiness_score,
          readiness_band: created.readiness_band,
          audit_checksum: created.audit_checksum,
          latency_ms: serverLatencyMs,
          idempotent_replay: replayed,
        }
      );

      res.status(replayed ? 200 : 201).json({
        data: created,
        latency_ms: serverLatencyMs,
        idempotent_replay: replayed,
        event,
      });
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to compute and persist biometric readiness score.'
      );
    }
  };

  const handleListScores = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    try {
      const scores = await repository.listScores(principal.tenantId);
      res.status(200).json({ data: scores, count: scores.length });
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to list biometric readiness scores.'
      );
    }
  };

  const handleGetScore = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const id = extractParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Score id is required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    try {
      const score = await repository.getScoreById(principal.tenantId, id);
      if (!score) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'Biometric readiness score not found.'
        );
        return;
      }
      res.status(200).json({ data: score });
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to retrieve biometric readiness score.'
      );
    }
  };

  const handleUpdateScore = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedAt = performance.now();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const id = extractParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Score id is required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }

    const parsed = UpdateScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid biometric readiness update payload.',
        parsed.error.issues
      );
      return;
    }

    try {
      const outcome = await repository.updateScore(
        principal.tenantId,
        id,
        parsed.data
      );
      if (!outcome) {
        sendError(res, 404, 'NOT_FOUND', 'Night not found.');
        return;
      }
      res.status(200).json({
        data: outcome,
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to update biometric readiness score.'
      );
    }
  };

  const handleDeleteScore = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const id = extractParamId(req);
    if (!id) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Score id is required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    try {
      const deleted = await repository.softDeleteScore(principal.tenantId, id);
      if (!deleted) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'Biometric readiness score not found.'
        );
        return;
      }
      res.status(200).json({ data: deleted, deleted: true });
    } catch (error) {
      if (error instanceof NightConflict) {
        sendError(
          res,
          409,
          'NIGHT_CONFLICT',
          'Night, version or replay conflict. Refresh the history.'
        );
        return;
      }
      resilience.recordFailure(principal.tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to delete biometric readiness score.'
      );
    }
  };

  // Static routes first so they are never shadowed by /:id
  router.get('/healthz', readGuard, handleHealthz);
  router.get('/stream', readGuard, handleStream);

  router.post('/', writeGuard, handleCreateScore);
  router.post('/scores', writeGuard, handleCreateScore);

  router.get('/', readGuard, handleListScores);
  router.get('/scores', readGuard, handleListScores);

  router.get('/scores/:id', readGuard, handleGetScore);
  router.patch('/scores/:id', writeGuard, handleUpdateScore);
  router.delete('/scores/:id', writeGuard, handleDeleteScore);

  router.get('/:id', readGuard, handleGetScore);
  router.patch('/:id', writeGuard, handleUpdateScore);
  router.delete('/:id', writeGuard, handleDeleteScore);

  return router;
}

export default createF04BiometricReadinessRouter();
