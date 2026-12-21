import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F66FitWrappedReelRepository,
  F66_REQUIRED_ASPECT_RATIO,
  F66_SOCIAL_SHARE_SLA_PCT,
} from '../../media/wrapped/f66FitWrappedReelRepository.js';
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

export const F66CreateReelSchema = z.object({
  recap_month: z.string().regex(/^\d{4}-\d{2}$/),
  aspect_ratio: z.string().default(F66_REQUIRED_ASPECT_RATIO),
  social_share_rate_pct: z.number().min(0).max(100).default(21),
  opt_in_anonymized_share: z.boolean().default(true),
  spot_k8s_batched: z.boolean().default(true),
  r38_highlight_script_enabled: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F66UpdateReelSchema = z.object({
  expected_version: z.number().int().min(1),
  social_share_rate_pct: z.number().min(0).max(100).optional(),
  spot_k8s_batched: z.boolean().optional(),
  status: z.enum(['rendered', 'sla_breach', 'archived']).optional(),
});

export interface F66RouterDeps {
  repository?: F66FitWrappedReelRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF66FitWrappedReelRouter(
  deps: F66RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F66FitWrappedReelRepository();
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
      feature: 'R14-F66',
      status: 'ok',
      degraded: false,
      schema: 'media.fit_wrapped_reels.v1',
      aspect_ratio: F66_REQUIRED_ASPECT_RATIO,
      sla_target: `>= ${F66_SOCIAL_SHARE_SLA_PCT}% social share rate`,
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
        event: 'fit_wrapped_reel_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          aspect_ratio: F66_REQUIRED_ASPECT_RATIO,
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
          message: 'Fit Wrapped reels circuit open',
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
        error: { code: 'NOT_FOUND', message: 'Fit Wrapped reel not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.social_share_rate_pct) >= F66_SOCIAL_SHARE_SLA_PCT,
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
          message: 'Fit Wrapped reels circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F66CreateReelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid Fit Wrapped reel payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!d.opt_in_anonymized_share) {
      res.status(403).json({
        error: {
          code: 'OPT_IN_ANONYMIZED_SHARE_REQUIRED',
          message:
            'Opt-in anonymized share consent is required for Fit Wrapped reels',
        },
      });
      return;
    }
    if (d.aspect_ratio !== F66_REQUIRED_ASPECT_RATIO) {
      res.status(400).json({
        error: {
          code: 'INVALID_ASPECT_RATIO',
          message: 'R09 Fit Wrapped reels require 9:16 vertical aspect ratio',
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
      (req.header('Idempotency-Key') ?? '').trim() || `f66-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      recapMonth: d.recap_month,
      aspectRatio: F66_REQUIRED_ASPECT_RATIO,
      socialShareRatePct: d.social_share_rate_pct,
      optInAnonymizedShare: d.opt_in_anonymized_share,
      spotK8sBatched: d.spot_k8s_batched,
      r38HighlightScriptEnabled: d.r38_highlight_script_enabled,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.fit_wrapped_reels.v1',
      '/api/v2/prod/fit-wrapped-reels',
      tenantId,
      {
        id: item.id,
        recap_month: item.recap_month,
        aspect_ratio: item.aspect_ratio,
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
    const parsed = F66UpdateReelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid Fit Wrapped reel update payload',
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
      socialShareRatePct: parsed.data.social_share_rate_pct,
      spotK8sBatched: parsed.data.spot_k8s_batched,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Fit Wrapped reel not found' },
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
        error: { code: 'NOT_FOUND', message: 'Fit Wrapped reel not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
