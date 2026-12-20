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
import { F16ApiKeyGrantsRepository } from '../../sdk/v1/f16ApiKeyGrantsRepository.js';

export const F16CreateGrantSchema = z.object({
  sdk_target: z
    .enum(['typescript-v1', 'python-v1', 'go-v1', 'grpc-proto-v1'])
    .default('typescript-v1'),
  grant_name: z.string().trim().min(1).max(160),
  scopes: z.array(z.string().trim().min(1)).min(1).default(['read']),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F16UpdateGrantSchema = z.object({
  expected_version: z.number().int().min(1),
  grant_name: z.string().trim().min(1).max(160).optional(),
  scopes: z.array(z.string().trim().min(1)).min(1).optional(),
  status: z.enum(['active', 'rotated', 'revoked']).optional(),
});

export interface F16RouterDeps {
  repository?: F16ApiKeyGrantsRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF16ApiKeyGrantsRouter(deps: F16RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F16ApiKeyGrantsRepository();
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
      feature: 'R14-F16',
      status: 'ok',
      degraded: false,
      schema: 'internal.core.v1',
      frozen_openapi_version: '1.0.0',
    });
  });

  router.use(authGuard);

  router.get('/grants', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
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

  router.get('/grants/:id', async (req: Request, res: Response) => {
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
      res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'SDK grant not found' } });
      return;
    }
    res.status(200).json({ item });
  });

  router.post('/grants', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F16CreateGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid SDK grant payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f16-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, issuedKeyPrefix } =
      await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        sdkTarget: d.sdk_target,
        grantName: d.grant_name,
        scopes: d.scopes,
        payloadJson: d.metadata,
      });

    const event = buildCloudEvent(
      'com.vitatalent.r14.frozen_v1_0_openapi_grpc_typed_client_sdks.v1',
      '/api/v2/sdk-grants',
      tenantId,
      { id: item.id, sdk_target: item.sdk_target, grant_name: item.grant_name }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      issued_key_prefix: issuedKeyPrefix,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/grants/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F16UpdateGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid SDK grant update payload',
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
      grantName: parsed.data.grant_name,
      scopes: parsed.data.scopes,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'SDK grant not found' },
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

  router.delete('/grants/:id', async (req: Request, res: Response) => {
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
      res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'SDK grant not found' } });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/grants/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'SDK grant not found' } });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'sdk.grant',
        data: { id: item.id, sdk_target: item.sdk_target },
      },
      { event: 'sdk.done', data: { id: item.id, status: item.status } },
    ]);
  });

  return router;
}

export default createF16ApiKeyGrantsRouter();
