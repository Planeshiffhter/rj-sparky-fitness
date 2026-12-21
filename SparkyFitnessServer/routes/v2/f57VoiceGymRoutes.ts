import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';
import {
  F57VoiceGymRepository,
  F57_VOICE_LOG_SLA_MS,
} from '../../voice/gym/f57VoiceGymRepository.js';

export const F57CreateVoiceGymSessionSchema = z.object({
  locale_code: z.string().trim().min(2).max(32),
  exercise_name: z.string().trim().min(1).max(255),
  logged_reps: z.number().int().min(1),
  logged_weight_kg: z.number().min(0),
  voice_log_latency_ms: z.number().int().min(0),
  vad_noise_gate_enabled: z.boolean(),
  ephemeral_audio_purged: z.boolean(),
  raw_audio_b64: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F57UpdateVoiceGymSessionSchema = z.object({
  expected_version: z.number().int().min(1),
  logged_reps: z.number().int().min(1).optional(),
  logged_weight_kg: z.number().min(0).optional(),
  voice_log_latency_ms: z.number().int().min(0).optional(),
  status: z.enum(['logged', 'sla_breach', 'noise_filtered']).optional(),
});

export interface F57RouterDeps {
  repository?: F57VoiceGymRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF57VoiceGymRouter(deps: F57RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F57VoiceGymRepository();
  const resilience =
    deps.resilience ??
    new TenantResilienceController({
      maxTokens: 120,
      failureThreshold: 5,
      windowMs: 30_000,
    });
  const authGuard = createProdAuthGuard(deps.authOptions);

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      feature: 'R14-F57',
      status: 'ok',
      degraded: false,
      schema: 'voice.gym_session.v1',
      sla_target: `< ${F57_VOICE_LOG_SLA_MS}ms voice log latency`,
    });
  });

  router.use(authGuard);

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 10);
    writeSseEvents(res, [
      {
        event: 'voice_gym_session_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_latency_ms: F57_VOICE_LOG_SLA_MS,
          items,
        },
      },
    ]);
  });

  router.get('/', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Voice gym coach circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const limit = Number(req.query.limit ?? 50);
    try {
      const items = await repo.listByTenant(
        tenantId,
        Number.isFinite(limit) ? limit : 50
      );
      resilience.setTenantDegraded(tenantId, false);
      res.status(200).json({ items, count: items.length });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
      });
    }
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Voice gym session not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.voice_log_latency_ms) < F57_VOICE_LOG_SLA_MS,
    });
  });

  router.post('/', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Voice gym coach circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F57CreateVoiceGymSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid voice gym session payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.ephemeral_audio_purged !== true) {
      res.status(400).json({
        error: {
          code: 'EPHEMERAL_AUDIO_REQUIRED',
          message:
            'Ephemeral audio stream must be purged; raw audio persistence is prohibited',
        },
      });
      return;
    }
    if (d.vad_noise_gate_enabled !== true) {
      res.status(400).json({
        error: {
          code: 'VAD_FILTER_REQUIRED',
          message: 'R10 aggressive VAD noise gate must be enabled',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f57-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      localeCode: d.locale_code,
      exerciseName: d.exercise_name,
      loggedReps: d.logged_reps,
      loggedWeightKg: d.logged_weight_kg,
      voiceLogLatencyMs: d.voice_log_latency_ms,
      vadNoiseGateEnabled: d.vad_noise_gate_enabled,
      ephemeralAudioPurged: d.ephemeral_audio_purged,
      rawAudioB64: d.raw_audio_b64,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.voice_gym_coach_session.v1',
      '/api/v2/prod/voice-gym',
      tenantId,
      {
        id: item.id,
        exercise_name: item.exercise_name,
        locale_code: item.locale_code,
        sla_met: slaMet,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      sla_met: slaMet,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F57UpdateVoiceGymSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid voice gym session update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      loggedReps: parsed.data.logged_reps,
      loggedWeightKg: parsed.data.logged_weight_kg,
      voiceLogLatencyMs: parsed.data.voice_log_latency_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Voice gym session not found',
          },
        });
        return;
      }
      res.status(409).json({
        error: {
          code: 'VERSION_CONFLICT',
          message: 'Optimistic lock version mismatch',
        },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.voice_gym_coach_session.updated.v1',
      '/api/v2/prod/voice-gym',
      tenantId,
      {
        id: updated.id,
        version: updated.version,
        status: updated.status,
      }
    );
    res.status(200).json({ item: updated, event });
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Voice gym session not found',
        },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.voice_gym_coach_session.deleted.v1',
      '/api/v2/prod/voice-gym',
      tenantId,
      {
        id,
        deleted: true,
      }
    );
    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}
