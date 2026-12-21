import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F77PopulationBenchmarkRepository,
  F77_ENT_CONTRACTS_SLA,
  F77_MAX_EPSILON_DP,
} from '../../analytics/benchmarks/f77PopulationBenchmarkRepository.js';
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

export const F77CreateBenchmarkSchema = z.object({
  cohort_segment: z.string().trim().min(1).max(128),
  epsilon_dp_budget: z.number().min(0).default(0.5),
  opt_in_verified: z.boolean().default(false),
  active_ent_contracts_count: z.number().int().min(0).default(10),
  benchmark_metric_value: z.number().finite(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F77UpdateBenchmarkSchema = z.object({
  expected_version: z.number().int().min(1),
  active_ent_contracts_count: z.number().int().min(0).optional(),
  benchmark_metric_value: z.number().finite().optional(),
  status: z.enum(['published', 'sla_breach', 'budget_exhausted']).optional(),
});

export interface F77RouterDeps {
  repository?: F77PopulationBenchmarkRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF77PopulationBenchmarkRouter(
  deps: F77RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F77PopulationBenchmarkRepository();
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
      feature: 'R14-F77',
      status: 'ok',
      degraded: false,
      schema: 'analytics.population_benchmark.v1',
      sla_target: '>= 10 Ent API contracts',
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
        event: 'population_benchmark_snapshot',
        data: { tenant_id: tenantId, count: items.length, items },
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
          message: 'Population wellness benchmark circuit open',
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
        error: { code: 'NOT_FOUND', message: 'Population benchmark not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.active_ent_contracts_count) >= F77_ENT_CONTRACTS_SLA,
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
          message: 'Population wellness benchmark circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F77CreateBenchmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid population benchmark payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.opt_in_verified !== true) {
      res.status(403).json({
        error: {
          code: 'OPT_IN_CONSENT_REQUIRED',
          message:
            'Verified opt-in consent is required before publishing population benchmarks',
        },
      });
      return;
    }
    if (d.epsilon_dp_budget > F77_MAX_EPSILON_DP) {
      res.status(400).json({
        error: {
          code: 'DP_BUDGET_EXCEEDED',
          message: `Differential privacy epsilon budget must not exceed ${F77_MAX_EPSILON_DP}`,
        },
      });
      return;
    }

    const signingSecret =
      deps.authOptions?.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.SESSION_SECRET ??
      '';
    if (signingSecret.length === 0) {
      res.status(500).json({
        error: {
          code: 'SIGNING_SECRET_MISSING',
          message: 'Server signing secret is not configured',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f77-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      cohortSegment: d.cohort_segment,
      epsilonDpBudget: d.epsilon_dp_budget,
      optInVerified: d.opt_in_verified,
      activeEntContractsCount: d.active_ent_contracts_count,
      benchmarkMetricValue: d.benchmark_metric_value,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.population_wellness_benchmark.v1',
      '/api/v2/prod/population-benchmarks',
      tenantId,
      {
        id: item.id,
        cohort_segment: item.cohort_segment,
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
    const parsed = F77UpdateBenchmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid population benchmark update payload',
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
      activeEntContractsCount: parsed.data.active_ent_contracts_count,
      benchmarkMetricValue: parsed.data.benchmark_metric_value,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Population benchmark not found',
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
        error: { code: 'NOT_FOUND', message: 'Population benchmark not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
