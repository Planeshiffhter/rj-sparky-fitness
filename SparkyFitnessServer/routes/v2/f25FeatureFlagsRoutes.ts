import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F25_EVAL_LATENCY_SLA_US,
  F25FeatureFlagsRepository,
} from '../../flags/growthbook/f25FeatureFlagsRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F25CreateAssignmentSchema = z.object({
  flag_key: z.string().trim().min(1).max(128),
  subject_key: z.string().trim().min(1).max(160),
  rollout_percentage: z.number().int().min(0).max(100).default(0),
  status: z.enum(['active', 'paused', 'archived']).default('active'),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F25UpdateAssignmentSchema = z.object({
  expected_version: z.number().int().min(1),
  rollout_percentage: z.number().int().min(0).max(100).optional(),
  status: z.enum(['active', 'paused', 'archived']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface F25RouterDeps {
  repository?: F25FeatureFlagsRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF25FeatureFlagsRouter(deps: F25RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F25FeatureFlagsRepository();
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
      feature: 'R14-F25',
      status: 'ok',
      degraded: false,
      provider: 'growthbook-sticky-sha256',
      eval_latency_sla_us: F25_EVAL_LATENCY_SLA_US,
    });
  });

  router.use(authGuard);

  router.get('/assignments', async (req: Request, res: Response) => {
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
          message: 'Feature flags circuit breaker open for tenant',
        },
        degraded: true,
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
      res.status(200).json({
        items,
        count: items.length,
        degraded: false,
      });
    } catch {
      const opened = resilience.recordFailure(tenantId);
      if (opened) {
        res.status(503).json({
          error: {
            code: 'CIRCUIT_OPEN',
            message: 'Feature flags circuit breaker open for tenant',
          },
          degraded: true,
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

  router.get('/assignments/:id', async (req: Request, res: Response) => {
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
          message: 'Feature flags circuit breaker open for tenant',
        },
        degraded: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Experiment assignment not found',
        },
      });
      return;
    }
    res.status(200).json({ item });
  });

  router.post('/assignments', async (req: Request, res: Response) => {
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
          message: 'Feature flags circuit breaker open for tenant',
        },
        degraded: true,
      });
      return;
    }
    const parsed = F25CreateAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid experiment assignment payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f25-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        flagKey: d.flag_key,
        subjectKey: d.subject_key,
        rolloutPercentage: d.rollout_percentage,
        status: d.status,
        payloadJson: d.metadata,
      });
      resilience.setTenantDegraded(tenantId, false);

      const event = buildCloudEvent(
        'com.vitatalent.r14.feature_flags_controlled_rollout.v1',
        '/api/v2/feature-flags',
        tenantId,
        {
          id: item.id,
          flag_key: item.flag_key,
          subject_key: item.subject_key,
          bucket_value: item.bucket_value,
          assigned_variant: item.assigned_variant,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        idempotent_replay: idempotentReplay,
        sla_met: item.eval_latency_us < F25_EVAL_LATENCY_SLA_US,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(503).json({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Failed to persist experiment assignment',
        },
        degraded: true,
      });
    }
  });

  router.patch('/assignments/:id', async (req: Request, res: Response) => {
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
          message: 'Feature flags circuit breaker open for tenant',
        },
        degraded: true,
      });
      return;
    }
    const parsed = F25UpdateAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid experiment assignment update payload',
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
      rolloutPercentage: parsed.data.rollout_percentage,
      status: parsed.data.status,
      payloadJson: parsed.data.metadata,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Experiment assignment not found',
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

  router.delete('/assignments/:id', async (req: Request, res: Response) => {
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
          message: 'Feature flags circuit breaker open for tenant',
        },
        degraded: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Experiment assignment not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/assignments/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Experiment assignment not found',
        },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'flag.assignment',
        data: {
          id: item.id,
          flag_key: item.flag_key,
          subject_key: item.subject_key,
          bucket_value: item.bucket_value,
          assigned_variant: item.assigned_variant,
        },
      },
      { event: 'flag.done', data: { id: item.id, status: item.status } },
    ]);
  });

  return router;
}

export default createF25FeatureFlagsRouter();
