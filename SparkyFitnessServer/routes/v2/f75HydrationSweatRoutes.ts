import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F75HydrationSweatRepository,
  F75_FLUID_LOSS_ERROR_SLA_PCT,
} from '../../hydration/sweat/f75HydrationSweatRepository.js';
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

export const F75CreateHydrationSweatSchema = z.object({
  ambient_temp_c: z.number().min(-20).max(60),
  sweat_rate_l_per_hr: z.number().min(0).max(10),
  sodium_mg_per_hr: z.number().min(0).max(5000),
  fluid_loss_error_pct: z.number().min(0).max(100),
  coarse_weather_loc_only: z.boolean().default(true),
  weigh_in_calibrated: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F75UpdateHydrationSweatSchema = z.object({
  expected_version: z.number().int().min(1),
  fluid_loss_error_pct: z.number().min(0).max(100).optional(),
  sweat_rate_l_per_hr: z.number().min(0).max(10).optional(),
  sodium_mg_per_hr: z.number().min(0).max(5000).optional(),
  status: z.enum(['calibrated', 'sla_breach', 'archived']).optional(),
});

export interface F75RouterDeps {
  repository?: F75HydrationSweatRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF75HydrationSweatRouter(
  deps: F75RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F75HydrationSweatRepository();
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
      feature: 'R14-F75',
      status: 'ok',
      degraded: false,
      schema: 'hydration.sweat_rate_modeler.v1',
      sla_target: `< ${F75_FLUID_LOSS_ERROR_SLA_PCT}% fluid-loss error`,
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
        event: 'hydration_sweat_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_pct: F75_FLUID_LOSS_ERROR_SLA_PCT,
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
          message: 'Hydration sweat modeler circuit open',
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
          message: 'Hydration sweat model not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.fluid_loss_error_pct) < F75_FLUID_LOSS_ERROR_SLA_PCT,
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
          message: 'Hydration sweat modeler circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F75CreateHydrationSweatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid hydration sweat model payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.coarse_weather_loc_only !== true) {
      res.status(400).json({
        error: {
          code: 'COARSE_LOCATION_ONLY_REQUIRED',
          message:
            'Coarse weather location only mode is required for privacy compliance',
        },
      });
      return;
    }
    if (d.weigh_in_calibrated !== true) {
      res.status(400).json({
        error: {
          code: 'WEIGH_IN_CALIBRATION_REQUIRED',
          message:
            'Weigh-in calibration is required before recording a sweat-rate model',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f75-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      ambientTempC: d.ambient_temp_c,
      sweatRateLPerHr: d.sweat_rate_l_per_hr,
      sodiumMgPerHr: d.sodium_mg_per_hr,
      fluidLossErrorPct: d.fluid_loss_error_pct,
      coarseWeatherLocOnly: d.coarse_weather_loc_only,
      weighInCalibrated: d.weigh_in_calibrated,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.hydration_sweat_modeler.v1',
      '/api/v2/prod/hydration-sweat-models',
      tenantId,
      {
        id: item.id,
        ambient_temp_c: item.ambient_temp_c,
        sweat_rate_l_per_hr: item.sweat_rate_l_per_hr,
        sodium_mg_per_hr: item.sodium_mg_per_hr,
        fluid_loss_error_pct: item.fluid_loss_error_pct,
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
    const parsed = F75UpdateHydrationSweatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid hydration sweat model update payload',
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
      fluidLossErrorPct: parsed.data.fluid_loss_error_pct,
      sweatRateLPerHr: parsed.data.sweat_rate_l_per_hr,
      sodiumMgPerHr: parsed.data.sodium_mg_per_hr,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Hydration sweat model not found',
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
          message: 'Hydration sweat model not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
