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
  F47_DEFAULT_READINESS_SCORE,
  F47_INJURY_RISK_RPE_CAP,
  F47_PR_PROGRESSION_SLA_PCT,
  PgHypertrophyDeloadRepository,
  computeEpley1RmKg,
} from '../../workouts/hypertrophy/f47HypertrophyDeloadRepository.js';

export const F47CreatePlanSchema = z.object({
  mesocycle_name: z.string().min(1).max(255),
  weekly_sets: z.number().int().min(1).max(60),
  estimated_1rm_kg: z.number().positive().max(1000).optional(),
  lift_weight_kg: z.number().positive().max(1000).optional(),
  lift_reps: z.number().int().min(1).max(30).optional(),
  target_rpe: z.number().min(5).max(10),
  injury_risk_flag: z.boolean().default(false),
  pr_progression_pct: z.number().min(0).max(500).default(0),
  readiness_score: z
    .number()
    .min(0)
    .max(100)
    .default(F47_DEFAULT_READINESS_SCORE),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F47UpdatePlanSchema = z.object({
  expected_version: z.number().int().min(1),
  mesocycle_name: z.string().min(1).max(255).optional(),
  weekly_sets: z.number().int().min(1).max(60).optional(),
  estimated_1rm_kg: z.number().positive().max(1000).optional(),
  target_rpe: z.number().min(5).max(10).optional(),
  injury_risk_flag: z.boolean().optional(),
  pr_progression_pct: z.number().min(0).max(500).optional(),
  readiness_score: z.number().min(0).max(100).optional(),
});

export interface F47RouterDeps {
  repository?: PgHypertrophyDeloadRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF47HypertrophyDeloadRouter(
  deps: F47RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new PgHypertrophyDeloadRepository();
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
      feature: 'R14-F47',
      status: 'ok',
      degraded: false,
      schema: 'workouts.hypertrophy_deload.v1',
      sla_target: `>= ${F47_PR_PROGRESSION_SLA_PCT}% PR progression`,
    });
  });

  router.use(authGuard);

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
          message: 'Hypertrophy deload circuit open',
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
        event: 'hypertrophy_deload_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_progression_pct: F47_PR_PROGRESSION_SLA_PCT,
          items,
        },
      },
    ]);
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
          message: 'Hypertrophy deload plan not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.pr_progression_pct >= F47_PR_PROGRESSION_SLA_PCT,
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
          message: 'Hypertrophy deload circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F47CreatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid hypertrophy deload payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.injury_risk_flag && d.target_rpe > F47_INJURY_RISK_RPE_CAP) {
      res.status(400).json({
        error: {
          code: 'RPE_CAP_EXCEEDED',
          message: `Target RPE cannot exceed ${F47_INJURY_RISK_RPE_CAP} when injury_risk_flag is true`,
        },
      });
      return;
    }

    const estimated1rmKg =
      d.estimated_1rm_kg ??
      (d.lift_weight_kg !== undefined && d.lift_reps !== undefined
        ? computeEpley1RmKg(d.lift_weight_kg, d.lift_reps)
        : undefined);

    if (estimated1rmKg === undefined) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'Provide either estimated_1rm_kg or both lift_weight_kg and lift_reps',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f47-${randomUUID()}`;

    const { item, idempotentReplay, recommendedSets, slaMet } =
      await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        mesocycleName: d.mesocycle_name,
        weeklySets: d.weekly_sets,
        estimated1rmKg,
        targetRpe: d.target_rpe,
        injuryRiskFlag: d.injury_risk_flag,
        prProgressionPct: d.pr_progression_pct,
        readinessScore: d.readiness_score,
        payloadJson: d.metadata,
      });

    const event = buildCloudEvent(
      'com.vitatalent.r14.adaptive_hypertrophy_deload.v1',
      '/api/v2/prod/hypertrophy-deload',
      tenantId,
      {
        id: item.id,
        mesocycle_name: item.mesocycle_name,
        auto_deload_triggered: item.auto_deload_triggered,
        recommended_sets: recommendedSets,
        status: item.status,
        sla_met: slaMet,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      recommended_sets: recommendedSets,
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
    const parsed = F47UpdatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid hypertrophy deload update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const existing = await repo.getById(tenantId, id);
    if (!existing) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Hypertrophy deload plan not found',
        },
      });
      return;
    }

    const effectiveInjuryRisk =
      parsed.data.injury_risk_flag ?? existing.injury_risk_flag;
    const effectiveTargetRpe = parsed.data.target_rpe ?? existing.target_rpe;
    if (effectiveInjuryRisk && effectiveTargetRpe > F47_INJURY_RISK_RPE_CAP) {
      res.status(400).json({
        error: {
          code: 'RPE_CAP_EXCEEDED',
          message: `Target RPE cannot exceed ${F47_INJURY_RISK_RPE_CAP} when injury_risk_flag is true`,
        },
      });
      return;
    }

    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      mesocycleName: parsed.data.mesocycle_name,
      weeklySets: parsed.data.weekly_sets,
      estimated1rmKg: parsed.data.estimated_1rm_kg,
      targetRpe: parsed.data.target_rpe,
      injuryRiskFlag: parsed.data.injury_risk_flag,
      prProgressionPct: parsed.data.pr_progression_pct,
      readinessScore: parsed.data.readiness_score,
    });

    if (!updated) {
      const stillExists = await repo.getById(tenantId, id);
      if (!stillExists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Hypertrophy deload plan not found',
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
      'com.vitatalent.r14.adaptive_hypertrophy_deload.updated.v1',
      `/api/v2/prod/hypertrophy-deload/${id}`,
      tenantId,
      {
        id: updated.id,
        version: updated.version,
        auto_deload_triggered: updated.auto_deload_triggered,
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
          message: 'Hypertrophy deload plan not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.adaptive_hypertrophy_deload.deleted.v1',
      `/api/v2/prod/hypertrophy-deload/${id}`,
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
