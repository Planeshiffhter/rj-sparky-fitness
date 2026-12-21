import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F39StandaloneDesktopRepository,
  F39_DEFAULT_VAULT_CIPHER,
  F39_SYNC_SLA_MS,
} from '../../apps/desktop/f39StandaloneDesktopRepository.js';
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

export const F39CreateSessionSchema = z.object({
  device_identifier: z.string().trim().min(1).max(256),
  os_platform: z.enum(['windows', 'macos', 'linux']),
  airgapped_mode: z.boolean().default(false),
  pending_deltas: z.number().int().min(0).default(0),
  sync_latency_ms: z.number().int().min(0).default(120),
  vault_cipher: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .default(F39_DEFAULT_VAULT_CIPHER),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F39UpdateSessionSchema = z.object({
  expected_version: z.number().int().min(1),
  os_platform: z.enum(['windows', 'macos', 'linux']).optional(),
  airgapped_mode: z.boolean().optional(),
  pending_deltas: z.number().int().min(0).optional(),
  sync_latency_ms: z.number().int().min(0).optional(),
  vault_cipher: z.string().trim().min(1).max(128).optional(),
  status: z.enum(['synced', 'sla_breach', 'airgapped']).optional(),
});

export interface F39RouterDeps {
  repository?: F39StandaloneDesktopRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF39StandaloneDesktopRouter(
  deps: F39RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F39StandaloneDesktopRepository();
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
      feature: 'R14-F39',
      status: 'ok',
      degraded: false,
      schema: 'apps.desktop.tauri.v1',
      sla_target: '< 250ms delta sync',
    });
  });

  router.use(authGuard);

  router.get('/sessions', async (req: Request, res: Response) => {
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
          message: 'Standalone desktop sync circuit open',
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

  router.get('/sessions/:id', async (req: Request, res: Response) => {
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
          message: 'Desktop sync session not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.sync_latency_ms < F39_SYNC_SLA_MS,
    });
  });

  router.post('/sessions', async (req: Request, res: Response) => {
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
          message: 'Standalone desktop sync circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F39CreateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid desktop sync session payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f39-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      deviceIdentifier: d.device_identifier,
      osPlatform: d.os_platform,
      airgappedMode: d.airgapped_mode,
      pendingDeltas: d.pending_deltas,
      syncLatencyMs: d.sync_latency_ms,
      vaultCipher: d.vault_cipher,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.standalone_desktop_application.v1',
      '/api/v2/prod/standalone-desktop',
      tenantId,
      {
        id: item.id,
        device_fingerprint_sha256: item.device_fingerprint_sha256,
        os_platform: item.os_platform,
        airgapped_mode: item.airgapped_mode,
        pending_deltas: item.pending_deltas,
        sync_latency_ms: item.sync_latency_ms,
        vault_cipher: item.vault_cipher,
        status: item.status,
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

  router.patch('/sessions/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F39UpdateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid desktop sync session update payload',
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
      osPlatform: parsed.data.os_platform,
      airgappedMode: parsed.data.airgapped_mode,
      pendingDeltas: parsed.data.pending_deltas,
      syncLatencyMs: parsed.data.sync_latency_ms,
      vaultCipher: parsed.data.vault_cipher,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Desktop sync session not found',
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
    res.status(200).json({
      item: updated,
      sla_met: updated.sync_latency_ms < F39_SYNC_SLA_MS,
    });
  });

  router.delete('/sessions/:id', async (req: Request, res: Response) => {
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
          message: 'Desktop sync session not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const items = await repo.listByTenant(tenantId, 20);
    writeSseEvents(res, [
      {
        event: 'desktop.session.sync',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_ms: F39_SYNC_SLA_MS,
          sessions: items.map((item) => ({
            id: item.id,
            os_platform: item.os_platform,
            airgapped_mode: item.airgapped_mode,
            pending_deltas: item.pending_deltas,
            sync_latency_ms: item.sync_latency_ms,
            status: item.status,
          })),
        },
      },
      {
        event: 'desktop.session.done',
        data: {
          tenant_id: tenantId,
          status: 'ok',
        },
      },
    ]);
  });

  return router;
}

export default createF39StandaloneDesktopRouter();
