import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F28LightragGraphRepository,
  GRAPH_QUERY_P95_SLA_MS,
  isGraphQuerySlaMet,
  validateGraphAcyclic,
} from '../../ai/graph-rag/f28LightragGraphRepository.js';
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

export const F28GraphEdgeSchema = z.object({
  from: z.string().trim().min(1).max(160),
  to: z.string().trim().min(1).max(160),
  relation: z.string().trim().min(1).max(100),
});

export const F28CreateGraphEntitySchema = z.object({
  entity_key: z.string().trim().min(1).max(160),
  entity_type: z.string().trim().min(1).max(64).default('concept'),
  edges: z.array(F28GraphEdgeSchema).default([]),
  query_p95_ms: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F28UpdateGraphEntitySchema = z.object({
  expected_version: z.number().int().min(1),
  entity_type: z.string().trim().min(1).max(64).optional(),
  edges: z.array(F28GraphEdgeSchema).optional(),
  query_p95_ms: z.number().int().min(0).optional(),
  status: z.enum(['indexed', 'sla_breach', 'stale']).optional(),
});

export interface F28RouterDeps {
  repository?: F28LightragGraphRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF28LightragGraphRouter(deps: F28RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F28LightragGraphRepository();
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
      feature: 'R14-F28',
      status: 'ok',
      degraded: false,
      schema: 'ai.graph_rag.v1',
      sla_target: `< ${GRAPH_QUERY_P95_SLA_MS}ms P95 2-hop hybrid graph query`,
    });
  });

  router.use(authGuard);

  router.get('/entities', async (req: Request, res: Response) => {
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
          message: 'LightRAG graph circuit open',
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

  router.get('/entities/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Graph entity not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isGraphQuerySlaMet(item.query_p95_ms),
    });
  });

  router.post('/entities', async (req: Request, res: Response) => {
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
          message: 'LightRAG graph circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F28CreateGraphEntitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid LightRAG graph entity payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!validateGraphAcyclic(d.entity_key, d.edges)) {
      res.status(400).json({
        error: {
          code: 'CYCLE_DETECTED',
          message: 'Directed graph edges contain a cycle',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f28-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      entityKey: d.entity_key,
      entityType: d.entity_type,
      edges: d.edges,
      queryP95Ms: d.query_p95_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.lightrag_multihop_context_enrichment.v1',
      '/api/v2/prod/lightrag-graph',
      tenantId,
      {
        id: item.id,
        entity_key: item.entity_key,
        entity_type: item.entity_type,
        graph_digest: item.graph_digest,
        query_p95_ms: item.query_p95_ms,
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

  router.patch('/entities/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F28UpdateGraphEntitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid LightRAG graph entity update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    if (parsed.data.edges !== undefined) {
      const existing = await repo.getById(tenantId, id);
      if (!existing) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Graph entity not found' },
        });
        return;
      }
      if (!validateGraphAcyclic(existing.entity_key, parsed.data.edges)) {
        res.status(400).json({
          error: {
            code: 'CYCLE_DETECTED',
            message: 'Directed graph edges contain a cycle',
          },
        });
        return;
      }
    }

    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      entityType: parsed.data.entity_type,
      edges: parsed.data.edges,
      queryP95Ms: parsed.data.query_p95_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Graph entity not found' },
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
      sla_met: isGraphQuerySlaMet(updated.query_p95_ms),
    });
  });

  router.delete('/entities/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Graph entity not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/entities/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Graph entity not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'graph.entity',
        data: {
          id: item.id,
          entity_key: item.entity_key,
          entity_type: item.entity_type,
          graph_digest: item.graph_digest,
          edge_count: item.edges_json.length,
        },
      },
      {
        event: 'graph.done',
        data: {
          id: item.id,
          status: item.status,
          query_p95_ms: item.query_p95_ms,
          sla_met: isGraphQuerySlaMet(item.query_p95_ms),
        },
      },
    ]);
  });

  return router;
}

export default createF28LightragGraphRouter();
