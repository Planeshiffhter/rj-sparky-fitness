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
  F34PwaSyncRepository,
  F34_LIGHTHOUSE_PWA_SLA_MIN,
} from '../../mobile/pwa/f34PwaSyncRepository.js';

export const F34CreateCursorSchema = z.object({
  device_key: z.string().trim().min(1).max(128),
  cursor_token: z.string().trim().min(1).max(160),
  pending_mutations: z.number().int().min(0).default(0),
  lighthouse_pwa_score: z.number().int().min(0).max(100).default(98),
  push_endpoint: z.string().trim().url().max(2048),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F34UpdateCursorSchema = z.object({
  expected_version: z.number().int().min(1),
  cursor_token: z.string().trim().min(1).max(160).optional(),
  pending_mutations: z.number().int().min(0).optional(),
  lighthouse_pwa_score: z.number().int().min(0).max(100).optional(),
  push_endpoint: z.string().trim().url().max(2048).optional(),
  status: z.enum(['synced', 'sla_breach', 'offline_queued']).optional(),
});

export interface F34RouterDeps {
  repository?: F34PwaSyncRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF34PwaSyncRouter(deps: F34RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F34PwaSyncRepository();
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
      feature: 'R14-F34',
      status: 'ok',
      degraded: false,
      schema: 'mobile.pwa.v1',
      sla_target: `Lighthouse PWA score >= ${F34_LIGHTHOUSE_PWA_SLA_MIN}`,
    });
  });

  router.use(authGuard);

  router.get('/cursors', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'PWA sync circuit open' },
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

  router.get('/cursors/:id', async (req: Request, res: Response) => {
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
          message: 'Mobile sync cursor not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.lighthouse_pwa_score >= F34_LIGHTHOUSE_PWA_SLA_MIN,
    });
  });

  router.post('/cursors', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'PWA sync circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F34CreateCursorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid mobile sync cursor payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f34-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      deviceKey: d.device_key,
      cursorToken: d.cursor_token,
      pendingMutations: d.pending_mutations,
      lighthousePwaScore: d.lighthouse_pwa_score,
      pushEndpoint: d.push_endpoint,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.f34_offline_pwa_sync_cursor.v1',
      '/api/v2/prod/pwa-sync',
      tenantId,
      {
        id: item.id,
        device_key: item.device_key,
        lighthouse_pwa_score: item.lighthouse_pwa_score,
        pending_mutations: item.pending_mutations,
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

  router.patch('/cursors/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F34UpdateCursorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid mobile sync cursor update payload',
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
      cursorToken: parsed.data.cursor_token,
      pendingMutations: parsed.data.pending_mutations,
      lighthousePwaScore: parsed.data.lighthouse_pwa_score,
      pushEndpoint: parsed.data.push_endpoint,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Mobile sync cursor not found',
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
      sla_met: updated.lighthouse_pwa_score >= F34_LIGHTHOUSE_PWA_SLA_MIN,
    });
  });

  router.delete('/cursors/:id', async (req: Request, res: Response) => {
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
          message: 'Mobile sync cursor not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/cursors/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Mobile sync cursor not found',
        },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'pwa.cursor.synced',
        data: {
          id: item.id,
          device_key: item.device_key,
          cursor_token: item.cursor_token,
          pending_mutations: item.pending_mutations,
          lighthouse_pwa_score: item.lighthouse_pwa_score,
        },
      },
      {
        event: 'pwa.cursor.done',
        data: {
          id: item.id,
          status: item.status,
          sla_met: item.lighthouse_pwa_score >= F34_LIGHTHOUSE_PWA_SLA_MIN,
        },
      },
    ]);
  });

  return router;
}

export default createF34PwaSyncRouter();
