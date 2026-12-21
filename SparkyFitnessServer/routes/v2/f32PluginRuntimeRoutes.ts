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
  F32CapabilityDeniedError,
  F32InvalidManifestHmacError,
  F32PluginRuntimeRepository,
  F32_COLD_START_SLA_MS,
} from '../../plugins/runtime/f32PluginRuntimeRepository.js';

export const F32CreateExtensionSchema = z.object({
  plugin_slug: z.string().trim().min(1).max(128),
  capabilities: z.array(z.string().trim().min(1)).default([]),
  cold_start_ms: z.number().int().min(0).default(10),
  manifest_hmac: z.string().length(64).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F32UpdateExtensionSchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(['active', 'sla_breach', 'disabled']).optional(),
  capabilities: z.array(z.string().trim().min(1)).optional(),
  cold_start_ms: z.number().int().min(0).optional(),
});

export interface F32RouterDeps {
  repository?: F32PluginRuntimeRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF32PluginRuntimeRouter(deps: F32RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F32PluginRuntimeRepository();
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
      feature: 'R14-F32',
      status: 'ok',
      degraded: false,
      schema: 'plugins.runtime.v1',
      sla_target: `< ${F32_COLD_START_SLA_MS}ms sandboxed hook cold-start`,
    });
  });

  router.use(authGuard);

  router.get('/extensions', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Plugin runtime circuit open' },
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

  router.get('/extensions/:id', async (req: Request, res: Response) => {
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
          message: 'Installed extension record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.cold_start_ms < F32_COLD_START_SLA_MS,
    });
  });

  router.post('/extensions', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Plugin runtime circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F32CreateExtensionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid plugin extension payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f32-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        pluginSlug: d.plugin_slug,
        capabilities: d.capabilities,
        coldStartMs: d.cold_start_ms,
        incomingManifestHmac: d.manifest_hmac,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.f32_sandboxed_plugin_hook_runtime.v1',
        '/api/v2/prod/plugin-runtime',
        tenantId,
        {
          id: item.id,
          plugin_slug: item.plugin_slug,
          capabilities_json: item.capabilities_json,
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
      if (err instanceof F32CapabilityDeniedError) {
        res.status(400).json({
          error: {
            code: 'CAPABILITY_DENIED',
            message: err.message,
            denied_capabilities: err.deniedCapabilities,
          },
        });
        return;
      }
      if (err instanceof F32InvalidManifestHmacError) {
        res.status(400).json({
          error: { code: 'INVALID_MANIFEST_HMAC', message: err.message },
        });
        return;
      }
      throw err;
    }
  });

  router.patch('/extensions/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F32UpdateExtensionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid plugin extension update payload',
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
        status: parsed.data.status,
        capabilities: parsed.data.capabilities,
        coldStartMs: parsed.data.cold_start_ms,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Installed extension record not found',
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
    } catch (err) {
      if (err instanceof F32CapabilityDeniedError) {
        res.status(400).json({
          error: {
            code: 'CAPABILITY_DENIED',
            message: err.message,
            denied_capabilities: err.deniedCapabilities,
          },
        });
        return;
      }
      throw err;
    }
  });

  router.delete('/extensions/:id', async (req: Request, res: Response) => {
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
          message: 'Installed extension record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/extensions/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Installed extension record not found',
        },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'plugin.loaded',
        data: {
          id: item.id,
          plugin_slug: item.plugin_slug,
          capabilities_json: item.capabilities_json,
          cold_start_ms: item.cold_start_ms,
        },
      },
      {
        event: 'plugin.done',
        data: { id: item.id, status: item.status },
      },
    ]);
  });

  return router;
}

export default createF32PluginRuntimeRouter();
