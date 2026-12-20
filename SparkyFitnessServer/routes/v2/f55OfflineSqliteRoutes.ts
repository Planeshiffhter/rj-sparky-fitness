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
  F55OfflineSqliteRepository,
  F55UnencryptedCacheRejectedError,
  F55_MAX_LOST_SETS_SLA,
} from '../../sync/sqlite/f55OfflineSqliteRepository.js';

export const F55CreateSyncSchema = z.object({
  device_label: z.string().trim().min(1).max(255),
  device_cache_encrypted: z.boolean(),
  crdt_merge_strategy: z
    .enum(['set_lww_crdt', 'or_set_crdt'])
    .default('or_set_crdt'),
  local_set_ids: z.array(z.string().min(1)).default([]),
  remote_set_ids: z.array(z.string().min(1)).default([]),
  lost_sets_count: z.number().int().min(0).default(0),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F55UpdateSyncSchema = z.object({
  expected_version: z.number().int().min(1),
  device_label: z.string().trim().min(1).max(255).optional(),
  device_cache_encrypted: z.boolean().optional(),
  crdt_merge_strategy: z.enum(['set_lww_crdt', 'or_set_crdt']).optional(),
  merged_set_count: z.number().int().min(0).optional(),
  lost_sets_count: z.number().int().min(0).optional(),
  status: z.enum(['synced', 'sla_breach', 'conflict_resolved']).optional(),
});

export interface F55RouterDeps {
  repository?: F55OfflineSqliteRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF55OfflineSqliteRouter(deps: F55RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F55OfflineSqliteRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F55',
      status: 'ok',
      degraded: false,
      schema: 'sync.offline_sqlite.v1',
      sla_target: '0 lost sets on CRDT merge',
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Offline SQLite sync circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'offline_sqlite_syncs.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sync_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'offline_sqlite_syncs.done',
        data: { tenant_id: tenantId, status: 'ok' },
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
          message: 'Offline SQLite sync circuit open',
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
          message: 'Offline SQLite sync record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.lost_sets_count) === F55_MAX_LOST_SETS_SLA,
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
          message: 'Offline SQLite sync circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F55CreateSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid offline SQLite sync payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f55-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet, mergedSetIds } =
        await repo.createOrReplay({
          tenantId,
          idempotencyKey,
          deviceLabel: d.device_label,
          deviceCacheEncrypted: d.device_cache_encrypted,
          crdtMergeStrategy: d.crdt_merge_strategy,
          localSetIds: d.local_set_ids,
          remoteSetIds: d.remote_set_ids,
          lostSetsCount: d.lost_sets_count,
          payloadJson: d.payload_json,
          signingSecret: deps.authOptions?.signingSecret,
        });

      const event = buildCloudEvent(
        'com.vitatalent.r14.offline_first_pwa_sqlite_sync.v1',
        '/api/v2/prod/offline-sqlite-syncs',
        tenantId,
        {
          id: item.id,
          device_label: item.device_label,
          device_cache_encrypted: item.device_cache_encrypted,
          crdt_merge_strategy: item.crdt_merge_strategy,
          merged_set_count: item.merged_set_count,
          lost_sets_count: item.lost_sets_count,
          sla_met: slaMet,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        merged_set_ids: mergedSetIds,
        sla_met: slaMet,
        idempotent_replay: idempotentReplay,
        event,
      });
    } catch (err) {
      if (err instanceof F55UnencryptedCacheRejectedError) {
        res.status(400).json({
          error: {
            code: 'UNENCRYPTED_CACHE_REJECTED',
            message: err.message,
            device_label: err.deviceLabel,
          },
        });
        return;
      }
      throw err;
    }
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
    const parsed = F55UpdateSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid offline SQLite sync update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    try {
      const updated = await repo.updateWithOptimisticLock({
        tenantId,
        id,
        expectedVersion: parsed.data.expected_version,
        deviceLabel: parsed.data.device_label,
        deviceCacheEncrypted: parsed.data.device_cache_encrypted,
        crdtMergeStrategy: parsed.data.crdt_merge_strategy,
        mergedSetCount: parsed.data.merged_set_count,
        lostSetsCount: parsed.data.lost_sets_count,
        status: parsed.data.status,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Offline SQLite sync record not found',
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
      const event = buildCloudEvent(
        'com.vitatalent.r14.offline_first_pwa_sqlite_sync.updated.v1',
        '/api/v2/prod/offline-sqlite-syncs',
        tenantId,
        {
          id: updated.id,
          version: updated.version,
          status: updated.status,
        }
      );
      res.status(200).json({ item: updated, event });
    } catch (err) {
      if (err instanceof F55UnencryptedCacheRejectedError) {
        res.status(400).json({
          error: {
            code: 'UNENCRYPTED_CACHE_REJECTED',
            message: err.message,
            device_label: err.deviceLabel,
          },
        });
        return;
      }
      throw err;
    }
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
          message: 'Offline SQLite sync record not found',
        },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.offline_first_pwa_sqlite_sync.deleted.v1',
      '/api/v2/prod/offline-sqlite-syncs',
      tenantId,
      { id, deleted: true }
    );
    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}

export default createF55OfflineSqliteRouter();
