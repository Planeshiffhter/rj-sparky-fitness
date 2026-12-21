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
  F58BarbellFormRepository,
  F58_MIN_FRAMING_CONFIDENCE_PCT,
  F58_MIN_TRACKING_FPS,
} from '../../vision/barbell/f58BarbellFormRepository.js';

export const F58CreateBarbellFormSchema = z.object({
  lift_type: z.enum(['squat', 'bench', 'deadlift', 'overhead_press']),
  mean_bar_velocity_mps: z.number().min(0),
  bar_path_deviation_mm: z.number().min(0),
  tracking_fps: z.number().int().min(1),
  framing_confidence_pct: z.number().min(0).max(100),
  on_device_only: z.boolean(),
  raw_video_uploaded: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F58UpdateBarbellFormSchema = z.object({
  expected_version: z.number().int().min(1),
  mean_bar_velocity_mps: z.number().min(0).optional(),
  bar_path_deviation_mm: z.number().min(0).optional(),
  tracking_fps: z.number().int().min(1).optional(),
  framing_confidence_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['analyzed', 'sla_breach', 'needs_reframe']).optional(),
});

export interface F58RouterDeps {
  repository?: F58BarbellFormRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF58BarbellFormRouter(deps: F58RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F58BarbellFormRepository();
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
      feature: 'R14-F58',
      status: 'ok',
      degraded: false,
      schema: 'vision.barbell_form_sessions.v1',
      sla_target: `>= ${F58_MIN_TRACKING_FPS} fps`,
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
        event: 'barbell_form_sessions_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          min_tracking_fps: F58_MIN_TRACKING_FPS,
          min_framing_confidence_pct: F58_MIN_FRAMING_CONFIDENCE_PCT,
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
          message: 'Barbell form analyzer circuit open',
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
          message: 'Barbell form session not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.tracking_fps) >= F58_MIN_TRACKING_FPS,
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
          message: 'Barbell form analyzer circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F58CreateBarbellFormSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid barbell form session payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.on_device_only !== true || d.raw_video_uploaded === true) {
      res.status(400).json({
        error: {
          code: 'ON_DEVICE_VIDEO_REQUIRED',
          message:
            'Video processing must remain 100% on-device; raw video uploads are prohibited',
        },
      });
      return;
    }
    if (d.framing_confidence_pct < F58_MIN_FRAMING_CONFIDENCE_PCT) {
      res.status(400).json({
        error: {
          code: 'FRAMING_GUIDE_REQUIRED',
          message: `Framing confidence must be at least ${F58_MIN_FRAMING_CONFIDENCE_PCT}% before analysis`,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f58-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      liftType: d.lift_type,
      meanBarVelocityMps: d.mean_bar_velocity_mps,
      barPathDeviationMm: d.bar_path_deviation_mm,
      trackingFps: d.tracking_fps,
      framingConfidencePct: d.framing_confidence_pct,
      onDeviceOnly: d.on_device_only,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.barbell_form_analyzer.v1',
      '/api/v2/prod/barbell-form',
      tenantId,
      {
        id: item.id,
        lift_type: item.lift_type,
        tracking_fps: item.tracking_fps,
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
    const parsed = F58UpdateBarbellFormSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid barbell form session update payload',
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
      meanBarVelocityMps: parsed.data.mean_bar_velocity_mps,
      barPathDeviationMm: parsed.data.bar_path_deviation_mm,
      trackingFps: parsed.data.tracking_fps,
      framingConfidencePct: parsed.data.framing_confidence_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Barbell form session not found',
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
      'com.vitatalent.r14.barbell_form_analyzer.updated.v1',
      '/api/v2/prod/barbell-form',
      tenantId,
      {
        id: updated.id,
        version: updated.version,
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
          message: 'Barbell form session not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.barbell_form_analyzer.deleted.v1',
      '/api/v2/prod/barbell-form',
      tenantId,
      { id, deleted: true }
    );

    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}
