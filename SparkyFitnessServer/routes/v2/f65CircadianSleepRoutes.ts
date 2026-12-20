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
  F65CircadianSleepRepository,
  F65_SLEEP_GAIN_SLA_MINUTES,
} from '../../recovery/circadian/f65CircadianSleepRepository.js';

export const F65CreateCircadianSleepPlanSchema = z.object({
  schedule_mode: z.enum(['standard', 'shift_work', 'jet_lag']),
  timezone_shift_hours: z.number().min(-14).max(14).default(0),
  avg_sleep_gain_minutes: z.number().min(-180).max(240),
  light_exposure_window: z.string().min(1).max(120),
  local_telemetry_only: z.boolean().default(false),
  trend_over_absolute: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F65UpdateCircadianSleepPlanSchema = z.object({
  expected_version: z.number().int().min(1),
  avg_sleep_gain_minutes: z.number().min(-180).max(240).optional(),
  light_exposure_window: z.string().min(1).max(120).optional(),
  status: z.enum(['optimized', 'sla_breach', 'archived']).optional(),
});

export interface F65RouterDeps {
  repository?: F65CircadianSleepRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF65CircadianSleepRouter(
  deps: F65RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F65CircadianSleepRepository();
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
      feature: 'R14-F65',
      status: 'ok',
      degraded: false,
      schema: 'recovery.circadian_sleep_plans.v1',
      sla_target: '+24m avg sleep gain',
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
        event: 'circadian_sleep_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_minutes: F65_SLEEP_GAIN_SLA_MINUTES,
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
          message: 'Circadian sleep optimizer circuit open',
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
          message: 'Circadian sleep plan not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.avg_sleep_gain_minutes) >= F65_SLEEP_GAIN_SLA_MINUTES,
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
          message: 'Circadian sleep optimizer circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F65CreateCircadianSleepPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid circadian sleep plan payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.local_telemetry_only !== true) {
      res.status(400).json({
        error: {
          code: 'LOCAL_TELEMETRY_REQUIRED',
          message:
            'Sleep and circadian telemetry must remain local-only (local_telemetry_only=true)',
        },
      });
      return;
    }
    if (d.trend_over_absolute !== true) {
      res.status(400).json({
        error: {
          code: 'TREND_MODE_REQUIRED',
          message:
            'Circadian optimizer requires trend-over-absolute scoring (trend_over_absolute=true)',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f65-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      scheduleMode: d.schedule_mode,
      timezoneShiftHours: d.timezone_shift_hours,
      avgSleepGainMinutes: d.avg_sleep_gain_minutes,
      lightExposureWindow: d.light_exposure_window,
      localTelemetryOnly: d.local_telemetry_only,
      trendOverAbsolute: d.trend_over_absolute,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.sleep_circadian_optimizer.v1',
      '/api/v2/prod/circadian-sleep',
      tenantId,
      {
        id: item.id,
        schedule_mode: item.schedule_mode,
        timezone_shift_hours: item.timezone_shift_hours,
        avg_sleep_gain_minutes: item.avg_sleep_gain_minutes,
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
    const parsed = F65UpdateCircadianSleepPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid circadian sleep plan update payload',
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
      avgSleepGainMinutes: parsed.data.avg_sleep_gain_minutes,
      lightExposureWindow: parsed.data.light_exposure_window,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Circadian sleep plan not found',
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
          message: 'Circadian sleep plan not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
