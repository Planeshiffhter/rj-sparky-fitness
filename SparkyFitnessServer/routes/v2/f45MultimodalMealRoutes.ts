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
  F45MultimodalMealRepository,
  isLogLatencySlaMet,
} from '../../nutrition/multimodal/f45MultimodalMealRepository.js';

export const F45CreateMealSchema = z.object({
  input_modality: z
    .enum(['plate_photo', 'voice_r10', 'hybrid'])
    .default('plate_photo'),
  locale_code: z.string().trim().min(2).max(16).default('en-IN'),
  estimated_grams: z.number().min(0).max(10_000),
  estimated_kcal: z.number().min(0).max(20_000),
  log_latency_ms: z.number().int().min(0).default(1200),
  ephemeral_media_purged: z.boolean().default(true),
  media_ref: z.string().trim().min(1).max(2048),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F45UpdateMealSchema = z.object({
  expected_version: z.number().int().min(1),
  input_modality: z.enum(['plate_photo', 'voice_r10', 'hybrid']).optional(),
  locale_code: z.string().trim().min(2).max(16).optional(),
  estimated_grams: z.number().min(0).max(10_000).optional(),
  estimated_kcal: z.number().min(0).max(20_000).optional(),
  log_latency_ms: z.number().int().min(0).optional(),
  ephemeral_media_purged: z.boolean().optional(),
  media_ref: z.string().trim().min(1).max(2048).optional(),
  status: z.enum(['logged', 'sla_breach']).optional(),
});

export interface F45RouterDeps {
  repository?: F45MultimodalMealRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF45MultimodalMealRouter(
  deps: F45RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F45MultimodalMealRepository();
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
      feature: 'R14-F45',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.multimodal_meal.v1',
      sla_target: '< 8s meal log time',
    });
  });

  router.use(authGuard);

  router.get('/meals', async (req: Request, res: Response) => {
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
          message: 'Multimodal meal log circuit open',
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

  router.get('/meals/:id', async (req: Request, res: Response) => {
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
          message: 'Multimodal meal log not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isLogLatencySlaMet(item.log_latency_ms),
    });
  });

  router.post('/meals', async (req: Request, res: Response) => {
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
          message: 'Multimodal meal log circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F45CreateMealSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid multimodal meal log payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.ephemeral_media_purged !== true) {
      res.status(400).json({
        error: {
          code: 'EPHEMERAL_PURGE_REQUIRED',
          message:
            'Ephemeral meal media must be purged before persisting meal logs',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f45-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      inputModality: d.input_modality,
      localeCode: d.locale_code,
      estimatedGrams: d.estimated_grams,
      estimatedKcal: d.estimated_kcal,
      logLatencyMs: d.log_latency_ms,
      ephemeralMediaPurged: d.ephemeral_media_purged,
      mediaRef: d.media_ref,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.multimodal_plate_photo_r10_voice_meal_log.v1',
      '/api/v2/prod/multimodal-meal',
      tenantId,
      {
        id: item.id,
        input_modality: item.input_modality,
        locale_code: item.locale_code,
        estimated_grams: item.estimated_grams,
        estimated_kcal: item.estimated_kcal,
        media_sha256: item.media_sha256,
        log_latency_ms: item.log_latency_ms,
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

  router.patch('/meals/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F45UpdateMealSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid multimodal meal log update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    if (
      parsed.data.ephemeral_media_purged !== undefined &&
      parsed.data.ephemeral_media_purged !== true
    ) {
      res.status(400).json({
        error: {
          code: 'EPHEMERAL_PURGE_REQUIRED',
          message:
            'Ephemeral meal media must be purged before persisting meal logs',
        },
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      inputModality: parsed.data.input_modality,
      localeCode: parsed.data.locale_code,
      estimatedGrams: parsed.data.estimated_grams,
      estimatedKcal: parsed.data.estimated_kcal,
      logLatencyMs: parsed.data.log_latency_ms,
      ephemeralMediaPurged: parsed.data.ephemeral_media_purged,
      mediaRef: parsed.data.media_ref,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Multimodal meal log not found',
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
      sla_met: isLogLatencySlaMet(updated.log_latency_ms),
    });
  });

  router.delete('/meals/:id', async (req: Request, res: Response) => {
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
          message: 'Multimodal meal log not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';

    if (id) {
      const item = await repo.getById(tenantId, id);
      if (!item) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Multimodal meal log not found',
          },
        });
        return;
      }
      writeSseEvents(res, [
        {
          event: 'meal.log',
          data: {
            id: item.id,
            input_modality: item.input_modality,
            locale_code: item.locale_code,
            estimated_grams: item.estimated_grams,
            estimated_kcal: item.estimated_kcal,
            media_sha256: item.media_sha256,
          },
        },
        {
          event: 'meal.done',
          data: {
            id: item.id,
            status: item.status,
            log_latency_ms: item.log_latency_ms,
            sla_met: isLogLatencySlaMet(item.log_latency_ms),
          },
        },
      ]);
      return;
    }

    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'meal.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          meals: items.map((item) => ({
            id: item.id,
            input_modality: item.input_modality,
            locale_code: item.locale_code,
            status: item.status,
            media_sha256: item.media_sha256,
          })),
        },
      },
      {
        event: 'meal.done',
        data: {
          tenant_id: tenantId,
          count: items.length,
        },
      },
    ]);
  });

  return router;
}

export default createF45MultimodalMealRouter();
