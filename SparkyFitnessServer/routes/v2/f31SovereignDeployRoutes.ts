import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F31SovereignDeployRepository,
  F31_COLD_BOOT_SLA_SEC,
} from '../../deploy/sovereign/f31SovereignDeployRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F31CreateReleaseSchema = z.object({
  release_tag: z.string().trim().min(1).max(64),
  helm_chart_version: z.string().trim().min(1).max(64).default('1.0.0'),
  cold_boot_sec: z.number().int().min(0).default(45),
  airgapped_verified: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F31UpdateReleaseSchema = z.object({
  expected_version: z.number().int().min(1),
  cold_boot_sec: z.number().int().min(0).optional(),
  airgapped_verified: z.boolean().optional(),
  status: z.enum(['reconciled', 'sla_breach', 'rolled_back']).optional(),
});

export interface F31RouterDeps {
  repository?: F31SovereignDeployRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF31SovereignDeployRouter(
  deps: F31RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F31SovereignDeployRepository();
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
      feature: 'R14-F31',
      status: 'ok',
      degraded: false,
      schema: 'deploy.sovereign.v1',
      sla_target: `< ${F31_COLD_BOOT_SLA_SEC}s cold cluster boot`,
    });
  });

  router.use(authGuard);

  router.get('/releases', async (req: Request, res: Response) => {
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
          message: 'Sovereign deploy circuit open',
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

  router.get('/releases/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Sovereign release not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.cold_boot_sec < F31_COLD_BOOT_SLA_SEC,
    });
  });

  router.post('/releases', async (req: Request, res: Response) => {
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
          message: 'Sovereign deploy circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F31CreateReleaseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid sovereign release payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f31-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      releaseTag: d.release_tag,
      helmChartVersion: d.helm_chart_version,
      coldBootSec: d.cold_boot_sec,
      airgappedVerified: d.airgapped_verified,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.air_gapped_sovereign_docker_helm_bundle.v1',
      '/api/v2/prod/sovereign-deploy',
      tenantId,
      {
        id: item.id,
        release_tag: item.release_tag,
        bundle_sha256: item.bundle_sha256,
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

  router.patch('/releases/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F31UpdateReleaseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid sovereign release update payload',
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
      coldBootSec: parsed.data.cold_boot_sec,
      airgappedVerified: parsed.data.airgapped_verified,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Sovereign release not found' },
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

  router.delete('/releases/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Sovereign release not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/releases/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Sovereign release not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'deploy.reconcile',
        data: {
          id: item.id,
          release_tag: item.release_tag,
          bundle_sha256: item.bundle_sha256,
        },
      },
      { event: 'deploy.done', data: { id: item.id, status: item.status } },
    ]);
  });

  return router;
}

export default createF31SovereignDeployRouter();
