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
  F68MenuMacroRepository,
  F68_MONTHLY_USAGE_SLA,
} from '../../nutrition/menu/f68MenuMacroRepository.js';

export const F68CreateMenuMacroSchema = z.object({
  restaurant_label: z.string().min(1).max(255),
  top_dish_recommendation: z.string().min(1).max(255),
  monthly_usage_count: z.number().int().min(0).default(F68_MONTHLY_USAGE_SLA),
  ephemeral_image_purged: z.boolean().default(true),
  r42_ingredient_fallback_used: z.boolean().default(false),
  r38_swap_suggested: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F68UpdateMenuMacroSchema = z.object({
  expected_version: z.number().int().min(1),
  top_dish_recommendation: z.string().min(1).max(255).optional(),
  monthly_usage_count: z.number().int().min(0).optional(),
  status: z.enum(['recommended', 'sla_breach', 'archived']).optional(),
});

export interface F68RouterDeps {
  repository?: F68MenuMacroRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF68MenuMacroRouter(deps: F68RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F68MenuMacroRepository();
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
      feature: 'R14-F68',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.restaurant_menu_macro.v1',
      sla_target: `>= ${F68_MONTHLY_USAGE_SLA}x/mo usage per Pro user`,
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
        event: 'menu_macro_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target: F68_MONTHLY_USAGE_SLA,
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
          message: 'Restaurant menu macro recommender circuit open',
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
          message: 'Restaurant menu macro recommendation not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.monthly_usage_count) >= F68_MONTHLY_USAGE_SLA,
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
          message: 'Restaurant menu macro recommender circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F68CreateMenuMacroSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid restaurant menu macro recommendation payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.ephemeral_image_purged !== true) {
      res.status(400).json({
        error: {
          code: 'EPHEMERAL_IMAGE_REQUIRED',
          message:
            'Menu photo must be processed ephemerally and purged after OCR extraction',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f68-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      restaurantLabel: d.restaurant_label,
      topDishRecommendation: d.top_dish_recommendation,
      monthlyUsageCount: d.monthly_usage_count,
      ephemeralImagePurged: d.ephemeral_image_purged,
      r42IngredientFallbackUsed: d.r42_ingredient_fallback_used,
      r38SwapSuggested: d.r38_swap_suggested,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.restaurant_menu_macro.v1',
      '/api/v2/prod/restaurant-menu-macros',
      tenantId,
      {
        id: item.id,
        restaurant_label: item.restaurant_label,
        top_dish_recommendation: item.top_dish_recommendation,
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
    const parsed = F68UpdateMenuMacroSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'Invalid restaurant menu macro recommendation update payload',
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
      topDishRecommendation: parsed.data.top_dish_recommendation,
      monthlyUsageCount: parsed.data.monthly_usage_count,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Restaurant menu macro recommendation not found',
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
          message: 'Restaurant menu macro recommendation not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
