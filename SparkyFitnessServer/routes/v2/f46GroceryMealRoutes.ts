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
  F46GroceryMealRepository,
  F46_PLANS_PER_WEEK_SLA,
  findAllergenOverlap,
} from '../../nutrition/grocery/f46GroceryMealRepository.js';

export const F46CreatePlanSchema = z.object({
  plan_title: z.string().min(1).max(255),
  weekly_budget_cents: z.number().int().positive().max(1_000_000),
  estimated_cost_cents: z.number().int().min(0).max(1_000_000),
  target_protein_g: z.number().int().min(0).max(600),
  excluded_allergens: z.array(z.string().min(1).max(64)).default([]),
  plan_allergens: z.array(z.string().min(1).max(64)).default([]),
  plans_per_week_rate: z.number().min(0).max(21).default(2.5),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F46UpdatePlanSchema = z.object({
  expected_version: z.number().int().min(1),
  estimated_cost_cents: z.number().int().min(0).max(1_000_000).optional(),
  plans_per_week_rate: z.number().min(0).max(21).optional(),
  status: z.enum(['optimized', 'over_budget', 'sla_breach']).optional(),
});

export interface F46RouterDeps {
  repository?: F46GroceryMealRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF46GroceryMealRouter(deps: F46RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F46GroceryMealRepository();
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
      feature: 'R14-F46',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.grocery_meal_planner.v1',
      sla_target: `>= ${F46_PLANS_PER_WEEK_SLA} plans/wk/user`,
    });
  });

  router.use(authGuard);

  router.get('/plans', async (req: Request, res: Response) => {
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
          message: 'Grocery meal planner circuit open',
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

  router.get('/plans/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Grocery meal plan not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.plans_per_week_rate) >= F46_PLANS_PER_WEEK_SLA,
      within_budget: item.estimated_cost_cents <= item.weekly_budget_cents,
    });
  });

  router.post('/plans', async (req: Request, res: Response) => {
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
          message: 'Grocery meal planner circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F46CreatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid grocery meal plan payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const allergenOverlaps = findAllergenOverlap(
      d.excluded_allergens,
      d.plan_allergens
    );
    if (allergenOverlaps.length > 0) {
      res.status(400).json({
        error: {
          code: 'ALLERGEN_VIOLATION',
          message: `Meal plan contains excluded allergens: ${allergenOverlaps.join(', ')}`,
          allergens: allergenOverlaps,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f46-${randomUUID()}`;
    const { item, idempotentReplay, slaMet, withinBudget } =
      await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        planTitle: d.plan_title,
        weeklyBudgetCents: d.weekly_budget_cents,
        estimatedCostCents: d.estimated_cost_cents,
        targetProteinG: d.target_protein_g,
        excludedAllergens: d.excluded_allergens,
        plansPerWeekRate: d.plans_per_week_rate,
        payloadJson: d.metadata,
      });

    const event = buildCloudEvent(
      'com.vitatalent.r14.smart_grocery_list_budget_meal_planner.v1',
      '/api/v2/prod/grocery-meal-planner',
      tenantId,
      {
        id: item.id,
        plan_title: item.plan_title,
        within_budget: withinBudget,
        sla_met: slaMet,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      sla_met: slaMet,
      within_budget: withinBudget,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/plans/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F46UpdatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid grocery meal plan update payload',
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
      estimatedCostCents: parsed.data.estimated_cost_cents,
      plansPerWeekRate: parsed.data.plans_per_week_rate,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Grocery meal plan not found' },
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

  router.delete('/plans/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Grocery meal plan not found' },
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
        event: 'grocery_meal_plan_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_plans_per_week: F46_PLANS_PER_WEEK_SLA,
          items,
        },
      },
    ]);
  });

  return router;
}
