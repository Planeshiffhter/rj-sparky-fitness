import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F22CrdtCoeditingRepository,
  F22InvalidDeltaHmacError,
  F22_MAX_ACTIVE_EDITORS,
  F22_MAX_PROPAGATION_P95_MS,
} from '../../collab/crdt/f22CrdtCoeditingRepository.js';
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

export const F22CreateCrdtSnapshotSchema = z.object({
  document_key: z.string().trim().min(1).max(160),
  state_vector_json: z.record(z.string(), z.unknown()).default({}),
  delta_payload_b64: z.string().trim().min(1),
  delta_hmac: z.string().trim().length(64).optional(),
  active_editors_count: z.number().int().min(0).default(1),
  propagation_p95_ms: z.number().int().min(0).default(0),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F22UpdateCrdtSnapshotSchema = z.object({
  expected_version: z.number().int().min(1),
  state_vector_json: z.record(z.string(), z.unknown()).optional(),
  delta_payload_b64: z.string().trim().min(1).optional(),
  delta_hmac: z.string().trim().length(64).optional(),
  active_editors_count: z.number().int().min(0).optional(),
  propagation_p95_ms: z.number().int().min(0).optional(),
  status: z.enum(['synced', 'converging', 'degraded']).optional(),
  payload_json: z.record(z.string(), z.unknown()).optional(),
});

export interface F22RouterDeps {
  repository?: F22CrdtCoeditingRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function enforceTenantGuards(
  resilience: TenantResilienceController,
  tenantId: string,
  res: Response
): boolean {
  if (resilience.isCircuitOpen(tenantId)) {
    res.status(503).json({
      error: {
        code: 'CIRCUIT_OPEN',
        message: 'CRDT service circuit breaker is open for tenant',
      },
      status: 'degraded',
    });
    return false;
  }
  if (!resilience.consumeRateToken(tenantId)) {
    res.status(429).json({
      error: { code: 'RATE_LIMITED', message: 'Too many requests' },
    });
    return false;
  }
  return true;
}

export function createF22CrdtCoeditingRouter(deps: F22RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F22CrdtCoeditingRepository();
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
      feature: 'R14-F22',
      status: 'ok',
      degraded: false,
      sla: {
        max_propagation_p95_ms: F22_MAX_PROPAGATION_P95_MS,
        max_active_editors: F22_MAX_ACTIVE_EDITORS,
      },
    });
  });

  router.use(authGuard);

  router.get('/snapshots', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const documentKey =
      typeof req.query.document_key === 'string'
        ? req.query.document_key
        : undefined;
    try {
      const items = await repo.listByTenant(tenantId, limit, documentKey);
      resilience.setTenantDegraded(tenantId, false);
      res.status(200).json({
        items,
        count: items.length,
        degraded: resilience.isTenantDegraded(tenantId),
      });
    } catch {
      const tripped = resilience.recordFailure(tenantId);
      if (tripped) {
        res.status(503).json({
          error: {
            code: 'CIRCUIT_OPEN',
            message: 'CRDT service circuit breaker tripped',
          },
          degraded_fallback_used: true,
          status: 'degraded',
        });
        return;
      }
      res.status(200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
      });
    }
  });

  router.get('/snapshots/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'CRDT snapshot not found' },
      });
      return;
    }
    res.status(200).json({ item });
  });

  router.post('/snapshots', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const parsed = F22CreateCrdtSnapshotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CRDT snapshot payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f22-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        documentKey: d.document_key,
        stateVectorJson: d.state_vector_json,
        deltaPayloadB64: d.delta_payload_b64,
        providedDeltaHmac: d.delta_hmac,
        activeEditorsCount: d.active_editors_count,
        propagationP95Ms: d.propagation_p95_ms,
        payloadJson: d.payload_json,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.crdt_multiplayer_coediting_presence.v1',
        '/api/v2/crdt-coediting',
        tenantId,
        {
          id: item.id,
          document_key: item.document_key,
          active_editors_count: item.active_editors_count,
          propagation_p95_ms: item.propagation_p95_ms,
          status: item.status,
          version: item.version,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        idempotent_replay: idempotentReplay,
        event,
      });
    } catch (err) {
      if (err instanceof F22InvalidDeltaHmacError) {
        res.status(400).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      resilience.recordFailure(tenantId);
      res.status(503).json({
        error: {
          code: 'STORAGE_UNAVAILABLE',
          message: 'Failed to persist CRDT snapshot',
        },
      });
    }
  });

  router.patch('/snapshots/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const parsed = F22UpdateCrdtSnapshotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CRDT snapshot update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const d = parsed.data;
    try {
      const updated = await repo.updateWithOptimisticLock({
        tenantId,
        id,
        expectedVersion: d.expected_version,
        stateVectorJson: d.state_vector_json,
        deltaPayloadB64: d.delta_payload_b64,
        providedDeltaHmac: d.delta_hmac,
        activeEditorsCount: d.active_editors_count,
        propagationP95Ms: d.propagation_p95_ms,
        status: d.status,
        payloadJson: d.payload_json,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: { code: 'NOT_FOUND', message: 'CRDT snapshot not found' },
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

      const event = buildCloudEvent(
        'com.vitatalent.r14.crdt_multiplayer_coediting_presence.updated.v1',
        '/api/v2/crdt-coediting',
        tenantId,
        {
          id: updated.id,
          document_key: updated.document_key,
          active_editors_count: updated.active_editors_count,
          propagation_p95_ms: updated.propagation_p95_ms,
          status: updated.status,
          version: updated.version,
        }
      );

      res.status(200).json({ item: updated, event });
    } catch (err) {
      if (err instanceof F22InvalidDeltaHmacError) {
        res.status(400).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      resilience.recordFailure(tenantId);
      res.status(503).json({
        error: {
          code: 'STORAGE_UNAVAILABLE',
          message: 'Failed to update CRDT snapshot',
        },
      });
    }
  });

  router.delete('/snapshots/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'CRDT snapshot not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/snapshots/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!enforceTenantGuards(resilience, tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'CRDT snapshot not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'crdt.snapshot',
        data: {
          id: item.id,
          document_key: item.document_key,
          state_vector_json: item.state_vector_json,
          delta_hmac: item.delta_hmac,
          version: item.version,
        },
      },
      {
        event: 'crdt.presence',
        data: {
          id: item.id,
          active_editors_count: item.active_editors_count,
          propagation_p95_ms: item.propagation_p95_ms,
          status: item.status,
        },
      },
      { event: 'crdt.done', data: { id: item.id, status: item.status } },
    ]);
  });

  return router;
}

export default createF22CrdtCoeditingRouter();
