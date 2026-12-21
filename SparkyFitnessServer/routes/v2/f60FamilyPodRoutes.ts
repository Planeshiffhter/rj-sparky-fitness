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
  F60FamilyPodRepository,
  F60GranularAclRequiredError,
  F60SeatLimitExceededError,
  F60_MIN_AVG_MEMBERS_PER_POD_SLA,
} from '../../social/pods/f60FamilyPodRepository.js';

export const F60CreateFamilyPodSchema = z.object({
  pod_name: z.string().trim().min(1).max(255),
  member_count: z.number().int(),
  avg_members_per_pod: z.number().min(1),
  hide_weight_default: z.boolean(),
  per_metric_acl_enabled: z.boolean(),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F60UpdateFamilyPodSchema = z.object({
  expected_version: z.number().int().min(1),
  pod_name: z.string().trim().min(1).max(255).optional(),
  member_count: z.number().int().optional(),
  avg_members_per_pod: z.number().min(1).optional(),
  hide_weight_default: z.boolean().optional(),
  per_metric_acl_enabled: z.boolean().optional(),
  status: z.enum(['active', 'sla_breach', 'paused']).optional(),
});

export interface F60RouterDeps {
  repository?: F60FamilyPodRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF60FamilyPodRouter(deps: F60RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F60FamilyPodRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F60',
      status: 'ok',
      degraded: false,
      schema: 'social.family_pod_plans.v1',
      sla_target: '>= 2.8 avg members per pod',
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
          message: 'Family pod plans circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'family_pod_plans.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          pod_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'family_pod_plans.done',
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
          message: 'Family pod plans circuit open',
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
          message: 'Family pod plan record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.avg_members_per_pod) >= F60_MIN_AVG_MEMBERS_PER_POD_SLA,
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
          message: 'Family pod plans circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F60CreateFamilyPodSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid family pod plan payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f60-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        podName: d.pod_name,
        memberCount: d.member_count,
        avgMembersPerPod: d.avg_members_per_pod,
        hideWeightDefault: d.hide_weight_default,
        perMetricAclEnabled: d.per_metric_acl_enabled,
        payloadJson: d.payload_json,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.family_accountability_pod_plan.v1',
        '/api/v2/prod/family-pod-plans',
        tenantId,
        {
          id: item.id,
          pod_name: item.pod_name,
          member_count: item.member_count,
          avg_members_per_pod: item.avg_members_per_pod,
          hide_weight_default: item.hide_weight_default,
          per_metric_acl_enabled: item.per_metric_acl_enabled,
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
      if (err instanceof F60GranularAclRequiredError) {
        res.status(400).json({
          error: {
            code: 'GRANULAR_ACL_REQUIRED',
            message: err.message,
            pod_name: err.podName,
          },
        });
        return;
      }
      if (err instanceof F60SeatLimitExceededError) {
        res.status(400).json({
          error: {
            code: 'SEAT_LIMIT_EXCEEDED',
            message: err.message,
            member_count: err.memberCount,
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
    const parsed = F60UpdateFamilyPodSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid family pod plan update payload',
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
        podName: parsed.data.pod_name,
        memberCount: parsed.data.member_count,
        avgMembersPerPod: parsed.data.avg_members_per_pod,
        hideWeightDefault: parsed.data.hide_weight_default,
        perMetricAclEnabled: parsed.data.per_metric_acl_enabled,
        status: parsed.data.status,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Family pod plan record not found',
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
        'com.vitatalent.r14.family_accountability_pod_plan.updated.v1',
        '/api/v2/prod/family-pod-plans',
        tenantId,
        {
          id: updated.id,
          version: updated.version,
          status: updated.status,
        }
      );
      res.status(200).json({ item: updated, event });
    } catch (err) {
      if (err instanceof F60GranularAclRequiredError) {
        res.status(400).json({
          error: {
            code: 'GRANULAR_ACL_REQUIRED',
            message: err.message,
            pod_name: err.podName,
          },
        });
        return;
      }
      if (err instanceof F60SeatLimitExceededError) {
        res.status(400).json({
          error: {
            code: 'SEAT_LIMIT_EXCEEDED',
            message: err.message,
            member_count: err.memberCount,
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
          message: 'Family pod plan record not found',
        },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.family_accountability_pod_plan.deleted.v1',
      '/api/v2/prod/family-pod-plans',
      tenantId,
      { id, deleted: true }
    );
    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}

export default createF60FamilyPodRouter();
