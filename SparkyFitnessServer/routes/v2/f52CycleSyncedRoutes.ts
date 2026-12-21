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
  type CyclePhase,
  F52CycleSyncedRepository,
  F52_PHASE_INTENSITY_DEFAULTS,
  F52_RETENTION_LIFT_SLA_PCT,
  computeCiphertextDigest,
  resolveIntensityMultiplier,
} from '../../wellness/cycle/f52CycleSyncedRepository.js';

export const F52CreatePlanSchema = z.object({
  cycle_phase: z.enum(['menstrual', 'follicular', 'ovulatory', 'luteal']),
  intensity_multiplier: z.number().min(0.5).max(1.25).optional(),
  e2ee_cipher_algo: z.literal('AES-256-GCM'),
  ciphertext_b64: z.string().min(1),
  iv_b64: z.string().min(1),
  plaintext_symptoms: z.string().optional(),
  retention_lift_pct: z.number().min(0).default(F52_RETENTION_LIFT_SLA_PCT),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F52UpdatePlanSchema = z.object({
  expected_version: z.number().int().min(1),
  cycle_phase: z
    .enum(['menstrual', 'follicular', 'ovulatory', 'luteal'])
    .optional(),
  intensity_multiplier: z.number().min(0.5).max(1.25).optional(),
  retention_lift_pct: z.number().min(0).optional(),
  status: z.enum(['synced', 'sla_breach', 'paused']).optional(),
});

export interface F52RouterDeps {
  repository?: F52CycleSyncedRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function checkE2eeGuard(
  body: unknown
): { ok: true } | { ok: false; message: string } {
  const raw = (body ?? {}) as Record<string, unknown>;
  const plaintext = raw.plaintext_symptoms;
  if (typeof plaintext === 'string' && plaintext.trim().length > 0) {
    return {
      ok: false,
      message:
        'Plaintext symptoms are forbidden (R08 client-only E2EE required).',
    };
  }
  if (
    plaintext !== undefined &&
    plaintext !== null &&
    typeof plaintext !== 'string'
  ) {
    return {
      ok: false,
      message:
        'Plaintext symptoms are forbidden (R08 client-only E2EE required).',
    };
  }
  if (raw.e2ee_cipher_algo !== 'AES-256-GCM') {
    return {
      ok: false,
      message: 'e2ee_cipher_algo must be AES-256-GCM.',
    };
  }
  if (
    typeof raw.ciphertext_b64 !== 'string' ||
    raw.ciphertext_b64.trim().length === 0
  ) {
    return {
      ok: false,
      message: 'ciphertext_b64 is required for R08 client-only E2EE.',
    };
  }
  if (typeof raw.iv_b64 !== 'string' || raw.iv_b64.trim().length === 0) {
    return {
      ok: false,
      message: 'iv_b64 is required for R08 client-only E2EE.',
    };
  }
  return { ok: true };
}

export function createF52CycleSyncedRouter(deps: F52RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F52CycleSyncedRepository();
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
      feature: 'R14-F52',
      status: 'ok',
      degraded: false,
      schema: 'wellness.cycle_synced_training.v1',
      e2ee_required: 'AES-256-GCM',
      sla_target: `>= ${F52_RETENTION_LIFT_SLA_PCT}% retention lift`,
      phase_intensity_defaults: F52_PHASE_INTENSITY_DEFAULTS,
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
        event: 'cycle_synced_plan_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_retention_lift_pct: F52_RETENTION_LIFT_SLA_PCT,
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
          message: 'Cycle-synced training service circuit open',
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
        error: { code: 'NOT_FOUND', message: 'Cycle-synced plan not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.retention_lift_pct) >= F52_RETENTION_LIFT_SLA_PCT,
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
          message: 'Cycle-synced training service circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const e2eeCheck = checkE2eeGuard(req.body);
    if (!e2eeCheck.ok) {
      res.status(400).json({
        error: {
          code: 'E2EE_REQUIRED',
          message: e2eeCheck.message,
        },
      });
      return;
    }

    const parsed = F52CreatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid cycle-synced plan payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const cyclePhase: CyclePhase = d.cycle_phase;
    const intensityMultiplier = resolveIntensityMultiplier(
      cyclePhase,
      d.intensity_multiplier
    );
    const ciphertextDigest = computeCiphertextDigest(
      d.ciphertext_b64.trim(),
      d.iv_b64.trim()
    );

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f52-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      cyclePhase,
      intensityMultiplier,
      e2eeCipherAlgo: d.e2ee_cipher_algo,
      ciphertextDigest,
      retentionLiftPct: d.retention_lift_pct,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.cycle_synced_training_hormonal_wellness.v1',
      '/api/v2/prod/cycle-synced-training',
      tenantId,
      {
        id: item.id,
        cycle_phase: item.cycle_phase,
        intensity_multiplier: item.intensity_multiplier,
        ciphertext_digest: item.ciphertext_digest,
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
    const parsed = F52UpdatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid cycle-synced plan update payload',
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
      cyclePhase: parsed.data.cycle_phase,
      intensityMultiplier: parsed.data.intensity_multiplier,
      retentionLiftPct: parsed.data.retention_lift_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Cycle-synced plan not found' },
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
      'com.vitatalent.r14.cycle_synced_training_hormonal_wellness.updated.v1',
      '/api/v2/prod/cycle-synced-training',
      tenantId,
      {
        id: updated.id,
        version: updated.version,
        cycle_phase: updated.cycle_phase,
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
        error: { code: 'NOT_FOUND', message: 'Cycle-synced plan not found' },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.cycle_synced_training_hormonal_wellness.deleted.v1',
      '/api/v2/prod/cycle-synced-training',
      tenantId,
      { id, deleted: true }
    );
    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}
