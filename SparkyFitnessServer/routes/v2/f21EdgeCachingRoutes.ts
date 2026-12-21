import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F21EdgeCachingRepository,
  computeLatencyReductionPct,
} from '../../core/perf/f21EdgeCachingRepository.js';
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

export const F21CreateBenchmarkSchema = z.object({
  route_key: z.string().trim().min(1).max(160),
  singleflight_key: z.string().trim().min(1).max(160),
  baseline_p95_ms: z.number().int().positive(),
  observed_p95_ms: z.number().int().min(0),
  cache_ttl_sec: z.number().int().min(0).default(60),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F21UpdateBenchmarkSchema = z.object({
  expected_version: z.number().int().min(1),
  observed_p95_ms: z.number().int().min(0).optional(),
  cache_ttl_sec: z.number().int().min(0).optional(),
  status: z.enum(['optimal', 'sla_breach', 'bypassed']).optional(),
});

export interface F21RouterDeps {
  repository?: F21EdgeCachingRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF21EdgeCachingRouter(deps: F21RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F21EdgeCachingRepository();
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
      feature: 'R14-F21',
      status: 'ok',
      degraded: false,
      schema: 'core.perf.v1',
      sla_target: '40%+ P95 latency reduction vs baseline',
    });
  });

  router.use(authGuard);

  router.get('/benchmarks', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Edge cache circuit open' },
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

  router.get('/benchmarks/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Benchmark run not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      latency_reduction_pct: computeLatencyReductionPct(
        item.baseline_p95_ms,
        item.observed_p95_ms
      ),
    });
  });

  router.post('/benchmarks', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Edge cache circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F21CreateBenchmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid edge caching benchmark payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f21-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, latencyReductionPct, slaMet } =
      await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        routeKey: d.route_key,
        singleflightKey: d.singleflight_key,
        baselineP95Ms: d.baseline_p95_ms,
        observedP95Ms: d.observed_p95_ms,
        cacheTtlSec: d.cache_ttl_sec,
        payloadJson: d.metadata,
      });

    const event = buildCloudEvent(
      'com.vitatalent.r14.edge_caching_streaming_latency_optimization.v1',
      '/api/v2/prod/edge-caching',
      tenantId,
      {
        id: item.id,
        route_key: item.route_key,
        singleflight_key: item.singleflight_key,
        latency_reduction_pct: latencyReductionPct,
        sla_met: slaMet,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      latency_reduction_pct: latencyReductionPct,
      sla_met: slaMet,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/benchmarks/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F21UpdateBenchmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid edge caching update payload',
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
      observedP95Ms: parsed.data.observed_p95_ms,
      cacheTtlSec: parsed.data.cache_ttl_sec,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Benchmark run not found' },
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

  router.delete('/benchmarks/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Benchmark run not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/benchmarks/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Benchmark run not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'perf.benchmark',
        data: {
          id: item.id,
          route_key: item.route_key,
          cache_etag: item.cache_etag,
        },
      },
      {
        event: 'perf.done',
        data: {
          id: item.id,
          status: item.status,
          latency_reduction_pct: computeLatencyReductionPct(
            item.baseline_p95_ms,
            item.observed_p95_ms
          ),
        },
      },
    ]);
  });

  return router;
}

export default createF21EdgeCachingRouter();
