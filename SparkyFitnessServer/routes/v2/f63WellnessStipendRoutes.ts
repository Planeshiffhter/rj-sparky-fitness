import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F63WellnessStipendRepository,
  F63_GMV_TAKE_RATE,
  F63_REDEMPTION_SLA_PCT,
} from '../../marketplace/stipend/f63WellnessStipendRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F63CreateStipendSchema = z.object({
  reward_channel: z.enum(['gift_card', 'hsa', 'gear_stipend']),
  points_redeemed: z.number().int().positive(),
  gmv_cents: z.number().int().positive(),
  reward_redemption_pct: z.number().min(0).max(100).default(75),
  wearable_verified: z.boolean().default(false),
  fraud_check_passed: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F63UpdateStipendSchema = z.object({
  expected_version: z.number().int().min(1),
  reward_redemption_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['redeemed', 'sla_breach', 'flagged']).optional(),
});

export interface F63RouterDeps {
  repository?: F63WellnessStipendRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF63WellnessStipendRouter(
  deps: F63RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F63WellnessStipendRepository();
  const resilience =
    deps.resilience ??
    new TenantResilienceController({
      maxTokens: 120,
      failureThreshold: 5,
      windowMs: 30_000,
    });
  const authGuard = createProdAuthGuard(deps.authOptions);
  const signingSecret =
    deps.authOptions?.signingSecret ??
    process.env.PROD_AUTH_SIGNING_SECRET ??
    process.env.SESSION_SECRET ??
    '';

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      feature: 'R14-F63',
      status: 'ok',
      degraded: false,
      schema: 'marketplace.wellness_stipend.v1',
      sla_target: `>= ${F63_REDEMPTION_SLA_PCT}% reward redemption`,
      gmv_take_rate_pct: F63_GMV_TAKE_RATE * 100,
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
        event: 'wellness_stipend_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          gmv_take_rate_pct: F63_GMV_TAKE_RATE * 100,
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
          message: 'Wellness stipend marketplace circuit open',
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
          message: 'Wellness stipend ledger entry not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.reward_redemption_pct) >= F63_REDEMPTION_SLA_PCT,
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
          message: 'Wellness stipend marketplace circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F63CreateStipendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid wellness stipend payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.wearable_verified !== true) {
      res.status(400).json({
        error: {
          code: 'WEARABLE_VERIFICATION_REQUIRED',
          message:
            'Wearable activity verification is required before redeeming a wellness stipend',
        },
      });
      return;
    }
    if (d.fraud_check_passed !== true) {
      res.status(403).json({
        error: {
          code: 'FRAUD_CHECK_FAILED',
          message:
            'Redemption blocked because anti-fraud verification did not pass',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f63-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      rewardChannel: d.reward_channel,
      pointsRedeemed: d.points_redeemed,
      gmvCents: d.gmv_cents,
      rewardRedemptionPct: d.reward_redemption_pct,
      wearableVerified: d.wearable_verified,
      fraudCheckPassed: d.fraud_check_passed,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.wellness_stipend_marketplace.v1',
      '/api/v2/prod/wellness-stipend-marketplace',
      tenantId,
      {
        id: item.id,
        reward_channel: item.reward_channel,
        gmv_cents: item.gmv_cents,
        platform_fee_cents: item.platform_fee_cents,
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
    const parsed = F63UpdateStipendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid wellness stipend update payload',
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
      rewardRedemptionPct: parsed.data.reward_redemption_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Wellness stipend ledger entry not found',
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
          message: 'Wellness stipend ledger entry not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
