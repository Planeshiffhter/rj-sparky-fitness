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
  F67RegionalCuisineRepository,
  F67_MACRO_ACCURACY_SLA_PCT,
} from '../../nutrition/regional/f67RegionalCuisineRepository.js';

export const F67CreateDishSchema = z.object({
  region_code: z.enum(['india', 'apac', 'latam', 'mena']),
  dish_name: z.string().min(1).max(255),
  macro_accuracy_pct: z.number().min(0).max(100).default(94),
  confidence_band_pct: z.number().finite(),
  community_verified: z.boolean().default(false),
  r42_ontology_linked: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F67UpdateDishSchema = z.object({
  expected_version: z.number().int().min(1),
  macro_accuracy_pct: z.number().min(0).max(100).optional(),
  confidence_band_pct: z.number().gt(0).max(50).optional(),
  status: z.enum(['verified', 'sla_breach', 'pending_review']).optional(),
});

export interface F67RouterDeps {
  repository?: F67RegionalCuisineRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF67RegionalCuisineRouter(
  deps: F67RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F67RegionalCuisineRepository();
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
      feature: 'R14-F67',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.regional_cuisine_graph.v1',
      sla_target: `> ${F67_MACRO_ACCURACY_SLA_PCT}% regional macro accuracy`,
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
        event: 'regional_cuisine_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_pct: F67_MACRO_ACCURACY_SLA_PCT,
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
          message: 'Regional cuisine nutrition graph circuit open',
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
          message: 'Regional cuisine dish node not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.macro_accuracy_pct) > F67_MACRO_ACCURACY_SLA_PCT,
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
          message: 'Regional cuisine nutrition graph circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F67CreateDishSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid regional cuisine dish payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.community_verified !== true) {
      res.status(400).json({
        error: {
          code: 'COMMUNITY_VERIFICATION_REQUIRED',
          message:
            'Regional cuisine and street-food entries require community verification',
        },
      });
      return;
    }

    if (d.confidence_band_pct <= 0 || d.confidence_band_pct > 50) {
      res.status(400).json({
        error: {
          code: 'CONFIDENCE_BAND_REQUIRED',
          message: 'confidence_band_pct must be > 0 and <= 50',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f67-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      regionCode: d.region_code,
      dishName: d.dish_name,
      macroAccuracyPct: d.macro_accuracy_pct,
      confidenceBandPct: d.confidence_band_pct,
      communityVerified: d.community_verified,
      r42OntologyLinked: d.r42_ontology_linked,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.regional_cuisine_graph.v1',
      '/api/v2/prod/regional-cuisine-graph',
      tenantId,
      {
        id: item.id,
        region_code: item.region_code,
        dish_name: item.dish_name,
        confidence_band_pct: item.confidence_band_pct,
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
    const parsed = F67UpdateDishSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid regional cuisine dish update payload',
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
      macroAccuracyPct: parsed.data.macro_accuracy_pct,
      confidenceBandPct: parsed.data.confidence_band_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Regional cuisine dish node not found',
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
          message: 'Regional cuisine dish node not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
