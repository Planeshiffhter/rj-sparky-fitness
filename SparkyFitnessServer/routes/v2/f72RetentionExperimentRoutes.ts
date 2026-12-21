import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F72RetentionExperimentRepository,
  F72_EXPERIMENTS_PER_QTR_SLA,
  F72_MAX_DAILY_FREQ_CAP,
} from '../../experiments/retention/f72RetentionExperimentRepository.js';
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

export const F72CreateExperimentSchema = z.object({
  experiment_key: z.string().min(1).max(128),
  cohort_anonymized: z.boolean().default(true),
  global_frequency_cap_per_day: z.number().int().min(0).default(2),
  experiments_per_quarter: z.number().int().min(0).default(24),
  free_to_pro_lift_pct: z.number().min(-100).max(1000).default(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F72UpdateExperimentSchema = z.object({
  expected_version: z.number().int().min(1),
  global_frequency_cap_per_day: z.number().int().min(0).optional(),
  experiments_per_quarter: z.number().int().min(0).optional(),
  free_to_pro_lift_pct: z.number().min(-100).max(1000).optional(),
  status: z.enum(['running', 'sla_breach', 'paused']).optional(),
});

export interface F72RouterDeps {
  repository?: F72RetentionExperimentRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF72RetentionExperimentRouter(
  deps: F72RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F72RetentionExperimentRepository();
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
      feature: 'R14-F72',
      status: 'ok',
      degraded: false,
      schema: 'experiments.retention_lab.v1',
      sla_target: `>= ${F72_EXPERIMENTS_PER_QTR_SLA} experiments/qtr`,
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
        event: 'retention_experiment_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_experiments_per_quarter: F72_EXPERIMENTS_PER_QTR_SLA,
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
          message: 'Retention experiment lab circuit open',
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
          message: 'Retention experiment not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.experiments_per_quarter) >= F72_EXPERIMENTS_PER_QTR_SLA,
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
          message: 'Retention experiment lab circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F72CreateExperimentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid retention experiment payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.cohort_anonymized !== true) {
      res.status(400).json({
        error: {
          code: 'ANONYMIZED_COHORT_REQUIRED',
          message:
            'Retention experiments require anonymized cohorts (cohort_anonymized must be true)',
        },
      });
      return;
    }
    if (d.global_frequency_cap_per_day > F72_MAX_DAILY_FREQ_CAP) {
      res.status(400).json({
        error: {
          code: 'FREQUENCY_CAP_EXCEEDED',
          message: `global_frequency_cap_per_day must not exceed ${F72_MAX_DAILY_FREQ_CAP}`,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f72-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      experimentKey: d.experiment_key,
      cohortAnonymized: d.cohort_anonymized,
      globalFrequencyCapPerDay: d.global_frequency_cap_per_day,
      experimentsPerQuarter: d.experiments_per_quarter,
      freeToProLiftPct: d.free_to_pro_lift_pct,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.retention_experiment_lab.v1',
      '/api/v2/prod/retention-experiments',
      tenantId,
      {
        id: item.id,
        experiment_key: item.experiment_key,
        experiments_per_quarter: item.experiments_per_quarter,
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
    const parsed = F72UpdateExperimentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid retention experiment update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    if (
      parsed.data.global_frequency_cap_per_day !== undefined &&
      parsed.data.global_frequency_cap_per_day > F72_MAX_DAILY_FREQ_CAP
    ) {
      res.status(400).json({
        error: {
          code: 'FREQUENCY_CAP_EXCEEDED',
          message: `global_frequency_cap_per_day must not exceed ${F72_MAX_DAILY_FREQ_CAP}`,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      globalFrequencyCapPerDay: parsed.data.global_frequency_cap_per_day,
      experimentsPerQuarter: parsed.data.experiments_per_quarter,
      freeToProLiftPct: parsed.data.free_to_pro_lift_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Retention experiment not found',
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
    res.status(200).json({ item: updated });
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
          message: 'Retention experiment not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
