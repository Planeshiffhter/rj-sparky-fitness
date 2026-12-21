import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F51HrWellnessRoiRepository,
  F51_MIN_K_ANONYMITY_COHORT,
  F51_NRR_SLA_PCT,
} from '../../analytics/hr/f51HrWellnessRoiRepository.js';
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

export const F51CreateRoiSchema = z.object({
  org_unit_label: z.string().trim().min(1).max(255),
  cohort_size: z.number().int().min(0),
  contains_individual_pii: z.boolean().default(false),
  burnout_risk_index: z.number().min(0).max(100),
  projected_nrr_pct: z.number().min(0).max(500).default(125),
  estimated_roi_bps: z.number().int().min(0).default(18500),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F51UpdateRoiSchema = z.object({
  expected_version: z.number().int().min(1),
  burnout_risk_index: z.number().min(0).max(100).optional(),
  projected_nrr_pct: z.number().min(0).max(500).optional(),
  status: z.enum(['published', 'sla_breach', 'archived']).optional(),
});

export interface F51RouterDeps {
  repository?: F51HrWellnessRoiRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF51HrWellnessRoiRouter(deps: F51RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F51HrWellnessRoiRepository();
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
      feature: 'R14-F51',
      status: 'ok',
      degraded: false,
      schema: 'analytics.hr_wellness_roi.v1',
      sla_target: `>= ${F51_NRR_SLA_PCT}% B2B NRR`,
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
        event: 'hr_wellness_roi_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          min_cohort_size: F51_MIN_K_ANONYMITY_COHORT,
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
          message: 'HR wellness ROI analytics circuit open',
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
          message: 'HR wellness ROI record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.projected_nrr_pct) >= F51_NRR_SLA_PCT,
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
          message: 'HR wellness ROI analytics circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F51CreateRoiSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid HR wellness ROI payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.contains_individual_pii) {
      res.status(400).json({
        error: {
          code: 'PII_LEAK_BLOCKED',
          message: 'Individual PII is strictly prohibited in HR ROI aggregates',
        },
      });
      return;
    }
    if (d.cohort_size < F51_MIN_K_ANONYMITY_COHORT) {
      res.status(400).json({
        error: {
          code: 'K_ANONYMITY_VIOLATION',
          message: `Cohort size must be at least ${F51_MIN_K_ANONYMITY_COHORT} staff for k-anonymity`,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f51-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      orgUnitLabel: d.org_unit_label,
      cohortSize: d.cohort_size,
      burnoutRiskIndex: d.burnout_risk_index,
      projectedNrrPct: d.projected_nrr_pct,
      estimatedRoiBps: d.estimated_roi_bps,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.hr_wellness_roi_burnout_analytics.v1',
      '/api/v2/prod/hr-wellness-roi',
      tenantId,
      {
        id: item.id,
        org_unit_label: item.org_unit_label,
        cohort_size: item.cohort_size,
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
    const parsed = F51UpdateRoiSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid HR wellness ROI update payload',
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
      burnoutRiskIndex: parsed.data.burnout_risk_index,
      projectedNrrPct: parsed.data.projected_nrr_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'HR wellness ROI record not found',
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
          message: 'HR wellness ROI record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
