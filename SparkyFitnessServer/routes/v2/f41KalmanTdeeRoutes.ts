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
  F41KalmanTdeeRepository,
  F41_TDEE_ERROR_SLA_KCAL,
} from '../../nutrition/tdee/f41KalmanTdeeRepository.js';

export const F41CreateEstimateSchema = z.object({
  window_days: z.number().int().min(1).max(90).default(14),
  observed_weight_kg: z.number().positive().max(400),
  prior_tdee_kcal: z.number().int().min(800).max(10000).default(2400),
  avg_intake_kcal: z.number().int().min(0).max(15000),
  weight_delta_kg: z.number().min(-20).max(20).default(0),
  interpolated_days: z.number().int().min(0).max(90).default(0),
  override_kalman_error_kcal: z.number().int().min(0).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F41UpdateEstimateSchema = z.object({
  expected_version: z.number().int().min(1),
  estimated_tdee_kcal: z.number().int().min(800).max(10000).optional(),
  kalman_error_kcal: z.number().int().min(0).optional(),
  status: z.enum(['converged', 'sla_breach', 'interpolated']).optional(),
});

export interface F41RouterDeps {
  repository?: F41KalmanTdeeRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF41KalmanTdeeRouter(deps: F41RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F41KalmanTdeeRepository();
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
      feature: 'R14-F41',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.kalman_tdee.v1',
      sla_target: `< ${F41_TDEE_ERROR_SLA_KCAL}kcal TDEE estimation error`,
    });
  });

  router.use(authGuard);

  router.get('/estimates', async (req: Request, res: Response) => {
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
          message: 'Kalman TDEE circuit open',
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

  router.get('/estimates/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Kalman TDEE estimate not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.kalman_error_kcal < F41_TDEE_ERROR_SLA_KCAL,
    });
  });

  router.post('/estimates', async (req: Request, res: Response) => {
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
          message: 'Kalman TDEE circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F41CreateEstimateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid Kalman TDEE payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f41-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      windowDays: d.window_days,
      observedWeightKg: d.observed_weight_kg,
      priorTdeeKcal: d.prior_tdee_kcal,
      avgIntakeKcal: d.avg_intake_kcal,
      weightDeltaKg: d.weight_delta_kg,
      interpolatedDays: d.interpolated_days,
      overrideKalmanErrorKcal: d.override_kalman_error_kcal,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.kalman_adaptive_tdee_engine.v1',
      '/api/v2/prod/kalman-tdee',
      tenantId,
      {
        id: item.id,
        estimated_tdee_kcal: item.estimated_tdee_kcal,
        kalman_error_kcal: item.kalman_error_kcal,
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

  router.patch('/estimates/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F41UpdateEstimateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid Kalman TDEE update payload',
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
      estimatedTdeeKcal: parsed.data.estimated_tdee_kcal,
      kalmanErrorKcal: parsed.data.kalman_error_kcal,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Kalman TDEE estimate not found',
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

  router.delete('/estimates/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Kalman TDEE estimate not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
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
        event: 'kalman_tdee_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_error_kcal: F41_TDEE_ERROR_SLA_KCAL,
          items,
        },
      },
    ]);
  });

  return router;
}
