import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F43ReadinessStrainRepository,
  F43_WELLNESS_DISCLAIMER,
} from '../../biometrics/readiness/f43ReadinessStrainRepository.js';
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

export const F43CreateScoreSchema = z.object({
  device_class: z.enum(['ring', 'watch', 'strap', 'phone']).default('watch'),
  hrv_ms: z.number().min(0).max(300),
  rhr_bpm: z.number().min(25).max(220),
  sleep_hours: z.number().min(0).max(24),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F43UpdateScoreSchema = z.object({
  expected_version: z.number().int().min(1),
  device_class: z.enum(['ring', 'watch', 'strap', 'phone']).optional(),
  hrv_ms: z.number().min(0).max(300).optional(),
  rhr_bpm: z.number().min(25).max(220).optional(),
  sleep_hours: z.number().min(0).max(24).optional(),
  status: z.enum(['calibrated', 'low_readiness']).optional(),
});

export interface F43RouterDeps {
  repository?: F43ReadinessStrainRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF43ReadinessStrainRouter(
  deps: F43RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F43ReadinessStrainRepository();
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
      feature: 'R14-F43',
      status: 'ok',
      degraded: false,
      schema: 'biometrics.readiness_strain.v1',
      disclaimer: F43_WELLNESS_DISCLAIMER,
    });
  });

  router.use(authGuard);

  router.get('/scores', async (req: Request, res: Response) => {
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
          message: 'Readiness and strain circuit open',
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
      res.status(200).json({
        items,
        count: items.length,
        disclaimer: F43_WELLNESS_DISCLAIMER,
      });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
        disclaimer: F43_WELLNESS_DISCLAIMER,
      });
    }
  });

  router.get('/scores/:id', async (req: Request, res: Response) => {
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
          message: 'Readiness and strain score not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      disclaimer: F43_WELLNESS_DISCLAIMER,
    });
  });

  router.post('/scores', async (req: Request, res: Response) => {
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
          message: 'Readiness and strain circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F43CreateScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid readiness and strain score payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f43-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      deviceClass: d.device_class,
      hrvMs: d.hrv_ms,
      rhrBpm: d.rhr_bpm,
      sleepHours: d.sleep_hours,
      payloadJson: d.payload_json,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.hardware_agnostic_readiness_strain_score.v1',
      '/api/v2/prod/readiness-strain',
      tenantId,
      {
        id: item.id,
        device_class: item.device_class,
        readiness_score: item.readiness_score,
        strain_score: item.strain_score,
        wellness_disclaimer: item.wellness_disclaimer,
        baseline_digest: item.baseline_digest,
        status: item.status,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      disclaimer: F43_WELLNESS_DISCLAIMER,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/scores/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F43UpdateScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid readiness and strain update payload',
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
      deviceClass: parsed.data.device_class,
      hrvMs: parsed.data.hrv_ms,
      rhrBpm: parsed.data.rhr_bpm,
      sleepHours: parsed.data.sleep_hours,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Readiness and strain score not found',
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
    res.status(200).json({
      item: updated,
      disclaimer: F43_WELLNESS_DISCLAIMER,
    });
  });

  router.delete('/scores/:id', async (req: Request, res: Response) => {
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
          message: 'Readiness and strain score not found',
        },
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
    const items = await repo.listByTenant(tenantId, 20);
    writeSseEvents(res, [
      {
        event: 'readiness_strain.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          score_ids: items.map((item) => item.id),
          disclaimer: F43_WELLNESS_DISCLAIMER,
        },
      },
      {
        event: 'readiness_strain.done',
        data: {
          tenant_id: tenantId,
          status: 'complete',
        },
      },
    ]);
  });

  return router;
}

export default createF43ReadinessStrainRouter();
