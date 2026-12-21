import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F53HealthspanRepository,
  F53_MONTHLY_VIEW_RATE_SLA,
  F53_WELLNESS_DISCLAIMER,
} from '../../longevity/healthspan/f53HealthspanRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F53CreateHealthspanSchema = z.object({
  vo2max_ml_kg_min: z.number().positive().max(120),
  hrv_ms: z.number().int().min(0).max(300),
  sleep_hours: z.number().min(0).max(24),
  strength_index: z.number().min(0).max(100),
  monthly_view_rate_pct: z.number().min(0).max(100).default(85),
  peer_reviewed_formula_ref: z.string().max(255).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F53UpdateHealthspanSchema = z.object({
  expected_version: z.number().int().min(1),
  vo2max_ml_kg_min: z.number().positive().max(120).optional(),
  hrv_ms: z.number().int().min(0).max(300).optional(),
  sleep_hours: z.number().min(0).max(24).optional(),
  strength_index: z.number().min(0).max(100).optional(),
  monthly_view_rate_pct: z.number().min(0).max(100).optional(),
  peer_reviewed_formula_ref: z.string().max(255).optional(),
  status: z.enum(['computed', 'sla_breach', 'stale']).optional(),
});

export interface F53RouterDeps {
  repository?: F53HealthspanRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF53HealthspanRouter(deps: F53RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F53HealthspanRepository();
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
      feature: 'R14-F53',
      status: 'ok',
      degraded: false,
      schema: 'longevity.healthspan_score.v1',
      wellness_disclaimer: F53_WELLNESS_DISCLAIMER,
      sla_target: `>= ${F53_MONTHLY_VIEW_RATE_SLA}% monthly view rate`,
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
        event: 'healthspan_score_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_monthly_view_rate_pct: F53_MONTHLY_VIEW_RATE_SLA,
          wellness_disclaimer: F53_WELLNESS_DISCLAIMER,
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
          message: 'Healthspan score circuit open',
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
        error: { code: 'NOT_FOUND', message: 'Healthspan score not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.monthly_view_rate_pct) >= F53_MONTHLY_VIEW_RATE_SLA,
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
          message: 'Healthspan score circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F53CreateHealthspanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid healthspan score payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const formulaRef = (d.peer_reviewed_formula_ref ?? '').trim();
    if (!formulaRef) {
      res.status(400).json({
        error: {
          code: 'FORMULA_CITATION_REQUIRED',
          message:
            'A non-empty peer_reviewed_formula_ref citation is required to compute a healthspan score',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f53-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      vo2maxMlKgMin: d.vo2max_ml_kg_min,
      hrvMs: d.hrv_ms,
      sleepHours: d.sleep_hours,
      strengthIndex: d.strength_index,
      monthlyViewRatePct: d.monthly_view_rate_pct,
      peerReviewedFormulaRef: formulaRef,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.healthspan_pace_of_aging_score.v1',
      '/api/v2/prod/healthspan-scores',
      tenantId,
      {
        id: item.id,
        healthspan_score: item.healthspan_score,
        pace_of_aging: item.pace_of_aging,
        wellness_disclaimer: item.wellness_disclaimer,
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

    const parsed = F53UpdateHealthspanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid healthspan score update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    if (
      parsed.data.peer_reviewed_formula_ref !== undefined &&
      !parsed.data.peer_reviewed_formula_ref.trim()
    ) {
      res.status(400).json({
        error: {
          code: 'FORMULA_CITATION_REQUIRED',
          message: 'peer_reviewed_formula_ref cannot be blank',
        },
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      vo2maxMlKgMin: parsed.data.vo2max_ml_kg_min,
      hrvMs: parsed.data.hrv_ms,
      sleepHours: parsed.data.sleep_hours,
      strengthIndex: parsed.data.strength_index,
      monthlyViewRatePct: parsed.data.monthly_view_rate_pct,
      peerReviewedFormulaRef: parsed.data.peer_reviewed_formula_ref,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Healthspan score not found' },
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

    const slaMet =
      Number(updated.monthly_view_rate_pct) >= F53_MONTHLY_VIEW_RATE_SLA;
    const event = buildCloudEvent(
      'com.vitatalent.r14.healthspan_pace_of_aging_score.updated.v1',
      '/api/v2/prod/healthspan-scores',
      tenantId,
      {
        id: updated.id,
        version: updated.version,
        healthspan_score: updated.healthspan_score,
        pace_of_aging: updated.pace_of_aging,
        sla_met: slaMet,
      }
    );

    res.status(200).json({ item: updated, sla_met: slaMet, event });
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
        error: { code: 'NOT_FOUND', message: 'Healthspan score not found' },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.healthspan_pace_of_aging_score.deleted.v1',
      '/api/v2/prod/healthspan-scores',
      tenantId,
      { id }
    );

    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}
