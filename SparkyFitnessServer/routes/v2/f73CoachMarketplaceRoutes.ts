import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F73CoachMarketplaceRepository,
  F73_GMV_SLA_USD,
  F73_MIN_COACH_RATING,
  F73_TAKE_RATE,
} from '../../marketplace/coaches/f73CoachMarketplaceRepository.js';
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

export const F73CreateProgramSchema = z.object({
  program_title: z.string().min(1).max(200),
  r19_cert_verified: z.boolean().default(true),
  coach_rating_score: z.number().min(0).max(5).default(4.8),
  program_price_cents: z.number().int().min(100),
  annualized_gmv_usd: z.number().min(0).default(F73_GMV_SLA_USD),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F73UpdateProgramSchema = z.object({
  expected_version: z.number().int().min(1),
  coach_rating_score: z.number().min(0).max(5).optional(),
  program_price_cents: z.number().int().min(100).optional(),
  annualized_gmv_usd: z.number().min(0).optional(),
  status: z.enum(['published', 'sla_breach', 'suspended']).optional(),
});

export interface F73RouterDeps {
  repository?: F73CoachMarketplaceRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF73CoachMarketplaceRouter(
  deps: F73RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F73CoachMarketplaceRepository();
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
      feature: 'R14-F73',
      status: 'ok',
      degraded: false,
      schema: 'marketplace.coach_program_store.v1',
      take_rate_pct: Math.round(F73_TAKE_RATE * 100),
      sla_target: '$2M annualized GMV',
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
        event: 'coach_marketplace_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          take_rate_pct: Math.round(F73_TAKE_RATE * 100),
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
          message: 'Coach marketplace circuit open',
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
          message: 'Coach marketplace program not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.annualized_gmv_usd) >= F73_GMV_SLA_USD,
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
          message: 'Coach marketplace circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F73CreateProgramSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid coach marketplace program payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.r19_cert_verified !== true) {
      res.status(403).json({
        error: {
          code: 'R19_CERT_REQUIRED',
          message:
            'Verified R19 certification is required to publish a coach marketplace program',
        },
      });
      return;
    }
    if (d.coach_rating_score < F73_MIN_COACH_RATING) {
      res.status(400).json({
        error: {
          code: 'COACH_RATING_GATE_FAILED',
          message: `Coach rating score must be at least ${F73_MIN_COACH_RATING.toFixed(1)}`,
        },
      });
      return;
    }

    const signingSecret =
      deps.authOptions?.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.SESSION_SECRET ??
      '';
    if (signingSecret.length === 0) {
      res.status(500).json({
        error: {
          code: 'SIGNING_SECRET_MISSING',
          message: 'Server signing secret is not configured',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f73-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      programTitle: d.program_title,
      r19CertVerified: d.r19_cert_verified,
      coachRatingScore: d.coach_rating_score,
      programPriceCents: d.program_price_cents,
      annualizedGmvUsd: d.annualized_gmv_usd,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.coach_marketplace_store.v1',
      '/api/v2/prod/coach-marketplace',
      tenantId,
      {
        id: item.id,
        program_title: item.program_title,
        program_price_cents: item.program_price_cents,
        platform_take_cents: item.platform_take_cents,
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
    const parsed = F73UpdateProgramSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid coach marketplace update payload',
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
      coachRatingScore: parsed.data.coach_rating_score,
      programPriceCents: parsed.data.program_price_cents,
      annualizedGmvUsd: parsed.data.annualized_gmv_usd,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Coach marketplace program not found',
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
          message: 'Coach marketplace program not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
