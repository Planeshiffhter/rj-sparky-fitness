import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F48_MIN_GPS_PRIVACY_RADIUS_M,
  F48_PREDICTION_ERROR_SLA_PCT,
  PgEnduranceRaceRepository,
} from '../../endurance/predictor/f48EnduranceRaceRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F48CreateModelSchema = z.object({
  race_distance: z
    .enum(['5k', '10k', 'half_marathon', 'marathon'])
    .default('10k'),
  trimp_score: z.number().min(0).max(2000),
  prior_ctl_score: z.number().min(0).max(500).default(45),
  prior_atl_score: z.number().min(0).max(500).default(50),
  predicted_finish_sec: z.number().int().min(60).max(86400).optional(),
  prediction_error_pct: z.number().min(0).max(100).default(1.8),
  is_indoor_run: z.boolean().default(false),
  gps_privacy_zone_radius_m: z.number().int().min(0).max(50000).default(250),
  raw_route_gpx: z.string().min(1).max(2_000_000).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F48UpdateModelSchema = z.object({
  expected_version: z.number().int().min(1),
  predicted_finish_sec: z.number().int().min(60).max(86400).optional(),
  prediction_error_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['calibrated', 'indoor_fallback', 'sla_breach']).optional(),
});

export interface F48RouterDeps {
  repository?: PgEnduranceRaceRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF48EnduranceRaceRouter(deps: F48RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new PgEnduranceRaceRepository();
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
      feature: 'R14-F48',
      status: 'ok',
      degraded: false,
      schema: 'endurance.race_predictor.v1',
      sla_target: `< ${F48_PREDICTION_ERROR_SLA_PCT}% race prediction error`,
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
          message: 'Endurance race predictor circuit open',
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
        event: 'endurance_race_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_error_pct: F48_PREDICTION_ERROR_SLA_PCT,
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
          message: 'Endurance race model not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.prediction_error_pct < F48_PREDICTION_ERROR_SLA_PCT,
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
          message: 'Endurance race predictor circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F48CreateModelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid endurance race model payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (
      !d.is_indoor_run &&
      d.gps_privacy_zone_radius_m < F48_MIN_GPS_PRIVACY_RADIUS_M
    ) {
      res.status(400).json({
        error: {
          code: 'GPS_PRIVACY_ZONE_REQUIRED',
          message: `Outdoor runs require gps_privacy_zone_radius_m >= ${F48_MIN_GPS_PRIVACY_RADIUS_M}`,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f48-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      raceDistance: d.race_distance,
      trimpScore: d.trimp_score,
      priorCtlScore: d.prior_ctl_score,
      priorAtlScore: d.prior_atl_score,
      predictedFinishSec: d.predicted_finish_sec,
      predictionErrorPct: d.prediction_error_pct,
      isIndoorRun: d.is_indoor_run,
      gpsPrivacyZoneRadiusM: d.gps_privacy_zone_radius_m,
      rawRouteGpx: d.raw_route_gpx,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.endurance_race_predictor.v1',
      '/api/v2/prod/endurance-race',
      tenantId,
      {
        id: item.id,
        race_distance: item.race_distance,
        trimp_source: item.trimp_source,
        ctl_score: item.ctl_score,
        atl_score: item.atl_score,
        tsb_score: item.tsb_score,
        predicted_finish_sec: item.predicted_finish_sec,
        prediction_error_pct: item.prediction_error_pct,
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
    const parsed = F48UpdateModelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid endurance race model update payload',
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
      predictedFinishSec: parsed.data.predicted_finish_sec,
      predictionErrorPct: parsed.data.prediction_error_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Endurance race model not found',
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
      'com.vitatalent.r14.endurance_race_predictor.updated.v1',
      '/api/v2/prod/endurance-race',
      tenantId,
      {
        id: updated.id,
        version: updated.version,
        predicted_finish_sec: updated.predicted_finish_sec,
        prediction_error_pct: updated.prediction_error_pct,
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
          message: 'Endurance race model not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.endurance_race_predictor.deleted.v1',
      '/api/v2/prod/endurance-race',
      tenantId,
      { id, deleted: true }
    );

    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}
