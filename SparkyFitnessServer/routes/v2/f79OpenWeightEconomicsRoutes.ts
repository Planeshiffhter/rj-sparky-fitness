import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F79OpenWeightEconomicsRepository,
  F79_QUARANTINED_MODELS,
  isF79EconomicsSlaMet,
} from '../../ai/economics/f79OpenWeightEconomicsRepository.js';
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

export const F79CreateEconomicsSchema = z.object({
  model_id: z.string().min(1).max(160),
  weight_license: z.string().min(1).max(120),
  gpu_tier: z.enum(['budget_l4', 'balanced_a40', 'enterprise_h100']),
  cost_per_active_user_usd: z.number().min(0),
  gross_margin_pct: z.number().min(0).max(100),
  qwen3_guard_enabled: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F79UpdateEconomicsSchema = z.object({
  expected_version: z.number().int().min(1),
  cost_per_active_user_usd: z.number().min(0).optional(),
  gross_margin_pct: z.number().min(0).max(100).optional(),
  gpu_tier: z.enum(['budget_l4', 'balanced_a40', 'enterprise_h100']).optional(),
  status: z.enum(['approved', 'sla_breach', 'quarantined']).optional(),
});

export interface F79RouterDeps {
  repository?: F79OpenWeightEconomicsRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF79OpenWeightEconomicsRouter(
  deps: F79RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F79OpenWeightEconomicsRepository();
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
      feature: 'R14-F79',
      status: 'ok',
      degraded: false,
      schema: 'ai.openweight_economics.v1',
      sla_target: '<= $0.06/user/mo & >= 95% gross margin',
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
        event: 'openweight_economics_snapshot',
        data: { tenant_id: tenantId, count: items.length, items },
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
          message: 'Open-weight AI economics circuit open',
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
          message: 'Open-weight economics record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isF79EconomicsSlaMet(
        item.gross_margin_pct,
        item.cost_per_active_user_usd
      ),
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
          message: 'Open-weight AI economics circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F79CreateEconomicsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid open-weight economics payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const lowerModelId = d.model_id.toLowerCase();
    if (F79_QUARANTINED_MODELS.some((q) => lowerModelId.includes(q))) {
      res.status(403).json({
        error: {
          code: 'QUARANTINED_MODEL_LICENSE_BLOCKED',
          message: `Model "${d.model_id}" is quarantined due to restricted weight license policy`,
        },
      });
      return;
    }
    if (d.qwen3_guard_enabled !== true) {
      res.status(400).json({
        error: {
          code: 'MEDICAL_SAFETY_GUARD_REQUIRED',
          message:
            'qwen3_guard_enabled must be true for open-weight AI economics records',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f79-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      modelId: d.model_id,
      weightLicense: d.weight_license,
      gpuTier: d.gpu_tier,
      costPerActiveUserUsd: d.cost_per_active_user_usd,
      grossMarginPct: d.gross_margin_pct,
      qwen3GuardEnabled: d.qwen3_guard_enabled,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.openweight_ai_economics.v1',
      '/api/v2/prod/openweight-economics',
      tenantId,
      {
        id: item.id,
        model_id: item.model_id,
        gpu_tier: item.gpu_tier,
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
    const parsed = F79UpdateEconomicsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid open-weight economics update payload',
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
      costPerActiveUserUsd: parsed.data.cost_per_active_user_usd,
      grossMarginPct: parsed.data.gross_margin_pct,
      gpuTier: parsed.data.gpu_tier,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Open-weight economics record not found',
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
          message: 'Open-weight economics record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
