import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F36MultiRegionRepository,
  F36_EDGE_TTFB_SLA_MS,
  validateRegions,
} from '../../infra/multi-region/f36MultiRegionRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F36CreateShardSchema = z.object({
  home_region: z.string().trim().min(2).max(32),
  replica_regions: z.array(z.string().trim().min(2).max(32)).default([]),
  geo_dns_target: z.string().trim().min(1).max(255),
  edge_ttfb_ms: z.number().int().min(0).default(32),
  replication_lag_ms: z.number().int().min(0).default(15),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F36UpdateShardSchema = z.object({
  expected_version: z.number().int().min(1),
  edge_ttfb_ms: z.number().int().min(0).optional(),
  replication_lag_ms: z.number().int().min(0).optional(),
  status: z.enum(['active', 'sla_breach', 'failover']).optional(),
});

export interface F36RouterDeps {
  repository?: F36MultiRegionRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF36MultiRegionRouter(deps: F36RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F36MultiRegionRepository();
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
      feature: 'R14-F36',
      status: 'ok',
      degraded: false,
      schema: 'infra.multi_region.v1',
      sla_target: `< ${F36_EDGE_TTFB_SLA_MS}ms global P95 edge-to-region TTFB`,
    });
  });

  router.use(authGuard);

  router.get('/shards', async (req: Request, res: Response) => {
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
          message: 'Multi-region shard circuit open',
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

  router.get('/shards/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Regional shard not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.edge_ttfb_ms < F36_EDGE_TTFB_SLA_MS,
    });
  });

  router.post('/shards', async (req: Request, res: Response) => {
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
          message: 'Multi-region shard circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F36CreateShardSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid regional shard payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const invalidRegions = validateRegions([
      d.home_region,
      ...d.replica_regions,
    ]);
    if (invalidRegions.length > 0) {
      res.status(400).json({
        error: {
          code: 'UNSUPPORTED_REGION',
          message: `Unsupported regions: ${invalidRegions.join(', ')}`,
          invalid_regions: invalidRegions,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f36-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      homeRegion: d.home_region,
      replicaRegions: d.replica_regions,
      geoDnsTarget: d.geo_dns_target,
      edgeTtfbMs: d.edge_ttfb_ms,
      replicationLagMs: d.replication_lag_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.active_active_multi_region_geo_replication.v1',
      '/api/v2/prod/multi-region',
      tenantId,
      {
        id: item.id,
        home_region: item.home_region,
        routing_digest: item.routing_digest,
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

  router.patch('/shards/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F36UpdateShardSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid regional shard update payload',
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
      edgeTtfbMs: parsed.data.edge_ttfb_ms,
      replicationLagMs: parsed.data.replication_lag_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Regional shard not found' },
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

  router.delete('/shards/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Regional shard not found' },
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
        event: 'multi_region_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_ms: F36_EDGE_TTFB_SLA_MS,
          items,
        },
      },
    ]);
  });

  return router;
}
