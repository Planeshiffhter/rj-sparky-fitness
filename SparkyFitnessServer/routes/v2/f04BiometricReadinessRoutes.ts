import { performance } from 'node:perf_hooks';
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
  F04BiometricReadinessRepository,
  type ReadinessBand,
} from '../../core/biometric/f04BiometricReadinessRepository.js';

const EVENT_SOURCE = '/api/v2/r14/f04/biometric-readiness';
const EVENT_TYPE_COMPUTED = 'com.sparkyfitness.r14.f04.readiness.computed';

const CreateScoreSchema = z.object({
  hrv_ms: z.number().finite().min(10).max(250),
  resting_hr_bpm: z.number().finite().min(30).max(140),
  sleep_hours: z.number().finite().min(0).max(24),
  notes: z.string().max(1000).optional(),
});

const UpdateScoreSchema = z.object({
  expected_version: z.number().int().min(1),
  hrv_ms: z.number().finite().min(10).max(250).optional(),
  resting_hr_bpm: z.number().finite().min(30).max(140).optional(),
  sleep_hours: z.number().finite().min(0).max(24).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export interface DeterministicReadinessResult {
  score: number;
  band: ReadinessBand;
}

/**
 * Deterministic biometric recovery & sleep readiness calculator.
 * Computes an integer score strictly in [0, 100] from HRV (ms),
 * resting heart rate (bpm), and sleep duration (hours).
 */
export function computeDeterministicReadinessScore(
  hrvMs: number,
  restingHrBpm: number,
  sleepHours: number
): DeterministicReadinessResult {
  const hrvNormalized = Math.min(1, Math.max(0, (hrvMs - 10) / 110));
  const rhrNormalized = Math.min(1, Math.max(0, (100 - restingHrBpm) / 60));
  const sleepNormalized = Math.min(1, Math.max(0, sleepHours / 8));

  const weighted =
    hrvNormalized * 40 + rhrNormalized * 30 + sleepNormalized * 30;
  const score = Math.min(100, Math.max(0, Math.round(weighted)));
  const band: ReadinessBand =
    score >= 75 ? 'optimal' : score >= 50 ? 'moderate' : 'recovery_needed';

  return { score, band };
}

function measureLatencyMs(startedAt: number): number {
  const elapsed = performance.now() - startedAt;
  return Math.max(0, Math.round(elapsed * 100) / 100);
}

function extractParamId(req: AuthenticatedProdRequest): string | null {
  const raw = req.params.id;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || value.trim().length === 0) {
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
    requiredRoles: ['member'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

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
      writeSseEvents(res, events);
    } catch {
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
    if (resilience.isCircuitOpen(principal.tenantId)) {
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

    const rawIdempotencyKey = req.header('idempotency-key');
    const idempotencyKey =
      rawIdempotencyKey && rawIdempotencyKey.trim().length > 0
        ? rawIdempotencyKey.trim()
        : null;

    try {
      if (idempotencyKey) {
        const existing = await repository.findByIdempotencyKey(
          principal.tenantId,
          idempotencyKey
        );
        if (existing) {
          const latencyMs = measureLatencyMs(startedAt);
          const event = buildCloudEvent(
            EVENT_TYPE_COMPUTED,
            EVENT_SOURCE,
            existing.id,
            {
              id: existing.id,
              tenant_id: existing.tenant_id,
              readiness_score: existing.readiness_score,
              readiness_band: existing.readiness_band,
              audit_checksum: existing.audit_checksum,
              latency_ms: latencyMs,
              idempotent_replay: true,
            }
          );
          res.status(201).json({
            data: existing,
            latency_ms: latencyMs,
            idempotent_replay: true,
            event,
          });
          return;
        }
      }

      const { hrv_ms, resting_hr_bpm, sleep_hours, notes } = parsed.data;
      const computed = computeDeterministicReadinessScore(
        hrv_ms,
        resting_hr_bpm,
        sleep_hours
      );
      const normalizedNotes = notes ?? null;
      const auditChecksum = computeSha256Hex({
        tenantId: principal.tenantId,
        actorId: principal.actorId,
        hrv_ms,
        resting_hr_bpm,
        sleep_hours,
        readiness_score: computed.score,
        readiness_band: computed.band,
        notes: normalizedNotes,
      });

      const persistLatencyMs = measureLatencyMs(startedAt);
      const created = await repository.createScore({
        tenantId: principal.tenantId,
        actorId: principal.actorId,
        hrvMs: hrv_ms,
        restingHrBpm: resting_hr_bpm,
        sleepHours: sleep_hours,
        readinessScore: computed.score,
        readinessBand: computed.band,
        latencyMs: persistLatencyMs,
        notes: normalizedNotes,
        idempotencyKey,
        auditChecksum,
      });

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
          idempotent_replay: false,
        }
      );

      res.status(201).json({
        data: created,
        latency_ms: serverLatencyMs,
        idempotent_replay: false,
        event,
      });
    } catch {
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
    } catch {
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
    } catch {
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
      const existing = await repository.getScoreById(principal.tenantId, id);
      if (!existing) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'Biometric readiness score not found.'
        );
        return;
      }

      const nextHrvMs = parsed.data.hrv_ms ?? existing.hrv_ms;
      const nextRestingHrBpm =
        parsed.data.resting_hr_bpm ?? existing.resting_hr_bpm;
      const nextSleepHours = parsed.data.sleep_hours ?? existing.sleep_hours;
      const nextNotes =
        parsed.data.notes !== undefined ? parsed.data.notes : existing.notes;

      const computed = computeDeterministicReadinessScore(
        nextHrvMs,
        nextRestingHrBpm,
        nextSleepHours
      );
      const auditChecksum = computeSha256Hex({
        tenantId: principal.tenantId,
        actorId: principal.actorId,
        hrv_ms: nextHrvMs,
        resting_hr_bpm: nextRestingHrBpm,
        sleep_hours: nextSleepHours,
        readiness_score: computed.score,
        readiness_band: computed.band,
        notes: nextNotes,
      });

      const latencyMs = measureLatencyMs(startedAt);
      const outcome = await repository.updateScore(principal.tenantId, id, {
        expectedVersion: parsed.data.expected_version,
        hrvMs: nextHrvMs,
        restingHrBpm: nextRestingHrBpm,
        sleepHours: nextSleepHours,
        readinessScore: computed.score,
        readinessBand: computed.band,
        latencyMs,
        notes: nextNotes,
        auditChecksum,
      });

      if (outcome === 'NOT_FOUND') {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'Biometric readiness score not found.'
        );
        return;
      }
      if (outcome === 'CONFLICT') {
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Biometric readiness score was modified concurrently; refresh and retry.'
        );
        return;
      }

      res.status(200).json({
        data: outcome,
        latency_ms: measureLatencyMs(startedAt),
      });
    } catch {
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
    } catch {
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
