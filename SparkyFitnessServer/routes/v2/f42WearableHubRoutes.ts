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
  F42UnsupportedProviderError,
  F42WearableHubRepository,
  F42_SYNC_UPTIME_SLA_BPS,
} from '../../wearables/hub/f42WearableHubRepository.js';

export const F42CreateSyncSchema = z.object({
  provider: z.string().trim().min(1).max(64),
  oauth_token: z.string().trim().min(1).max(4096),
  records_ingested: z.number().int().min(0).default(0),
  sync_uptime_bps: z.number().int().min(0).max(10000).default(9950),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F42UpdateSyncSchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(['synced', 'sla_breach', 'paused']).optional(),
  records_ingested: z.number().int().min(0).optional(),
  sync_uptime_bps: z.number().int().min(0).max(10000).optional(),
});

export interface F42RouterDeps {
  repository?: F42WearableHubRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF42WearableHubRouter(deps: F42RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F42WearableHubRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F42',
      status: 'ok',
      degraded: false,
      schema: 'wearables.hub.v1',
      sla_target: '> 99.2% sync uptime',
    });
  });

  router.use(authGuard);

  router.get('/syncs', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Wearable hub circuit open' },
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

  router.get('/syncs/:id', async (req: Request, res: Response) => {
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
          message: 'Wearable hub sync record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.sync_uptime_bps >= F42_SYNC_UPTIME_SLA_BPS,
    });
  });

  router.post('/syncs', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Wearable hub circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F42CreateSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid wearable hub sync payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f42-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        provider: d.provider,
        oauthToken: d.oauth_token,
        recordsIngested: d.records_ingested,
        syncUptimeBps: d.sync_uptime_bps,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.unified_multi_wearable_telemetry_hub.v1',
        '/api/v2/prod/wearable-hub',
        tenantId,
        {
          id: item.id,
          provider: item.provider,
          records_ingested: item.records_ingested,
          sync_uptime_bps: item.sync_uptime_bps,
          sla_met: slaMet,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        sla_met: slaMet,
        idempotent_replay: idempotentReplay,
        event,
      });
    } catch (err) {
      if (err instanceof F42UnsupportedProviderError) {
        res.status(400).json({
          error: {
            code: 'UNSUPPORTED_PROVIDER',
            message: err.message,
            provider: err.provider,
          },
        });
        return;
      }
      throw err;
    }
  });

  router.patch('/syncs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F42UpdateSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid wearable hub sync update payload',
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
      status: parsed.data.status,
      recordsIngested: parsed.data.records_ingested,
      syncUptimeBps: parsed.data.sync_uptime_bps,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Wearable hub sync record not found',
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

  router.delete('/syncs/:id', async (req: Request, res: Response) => {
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
          message: 'Wearable hub sync record not found',
        },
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: { code: 'CIRCUIT_OPEN', message: 'Wearable hub circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'wearable_hub.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sync_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'wearable_hub.done',
        data: { tenant_id: tenantId, status: 'ok' },
      },
    ]);
  });

  return router;
}

export default createF42WearableHubRouter();
