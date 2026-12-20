import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  isAcyclicDag,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';
import {
  F40PlatformIntegrationRepository,
  isBootstrapSlaMet,
  validateParticipatingRepos,
} from '../../platform/integration/f40PlatformIntegrationRepository.js';

export const F40WorkflowStepSchema = z.object({
  id: z.string().trim().min(1).max(128),
  depends_on: z.array(z.string().trim().min(1).max(128)).optional(),
  action: z.string().trim().min(1).max(255),
});

export const F40CreateBindingSchema = z.object({
  platform_track: z
    .enum(['standalone_only', 'integrated', 'hybrid'])
    .default('integrated'),
  sdk_version: z.string().trim().min(1).max(64),
  participating_repos: z
    .array(z.string().trim().min(1).max(32))
    .default(['R14']),
  workflow_steps: z.array(F40WorkflowStepSchema).default([]),
  standalone_guaranteed: z.boolean().default(true),
  bootstrap_ms: z.number().int().min(0).default(120),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F40UpdateBindingSchema = z.object({
  expected_version: z.number().int().min(1),
  platform_track: z
    .enum(['standalone_only', 'integrated', 'hybrid'])
    .optional(),
  sdk_version: z.string().trim().min(1).max(64).optional(),
  participating_repos: z.array(z.string().trim().min(1).max(32)).optional(),
  workflow_steps: z.array(F40WorkflowStepSchema).optional(),
  standalone_guaranteed: z.boolean().optional(),
  bootstrap_ms: z.number().int().min(0).optional(),
  status: z
    .enum(['integrated', 'standalone', 'sla_breach', 'halted'])
    .optional(),
});

export interface F40RouterDeps {
  repository?: F40PlatformIntegrationRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function checkWorkflowDagAcyclic(
  steps: Array<{ id: string; depends_on?: string[] }>
): boolean {
  const nodeSet = new Set<string>();
  const edges: Array<{ from: string; to: string }> = [];
  for (const step of steps) {
    nodeSet.add(step.id);
    for (const dep of step.depends_on ?? []) {
      nodeSet.add(dep);
      edges.push({ from: dep, to: step.id });
    }
  }
  return isAcyclicDag(Array.from(nodeSet), edges);
}

export function createF40PlatformIntegrationRouter(
  deps: F40RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F40PlatformIntegrationRepository();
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
      feature: 'R14-F40',
      status: 'ok',
      degraded: false,
      schema: 'contracts.platform.sdk.p1_p8.v1',
      sla_target: '< 500ms SDK bootstrap',
    });
  });

  router.use(authGuard);

  router.get('/bindings', async (req: Request, res: Response) => {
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
          message: 'Platform integration circuit open',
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

  router.get('/bindings/:id', async (req: Request, res: Response) => {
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
          message: 'Platform integration binding not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isBootstrapSlaMet(item.bootstrap_ms),
    });
  });

  router.post('/bindings', async (req: Request, res: Response) => {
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
          message: 'Platform integration circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F40CreateBindingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid platform integration binding payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.standalone_guaranteed !== true) {
      res.status(400).json({
        error: {
          code: 'STANDALONE_GUARANTEE_REQUIRED',
          message:
            'Platform integration bindings must guarantee standalone operability',
        },
      });
      return;
    }

    const unknownRepos = validateParticipatingRepos(d.participating_repos);
    if (unknownRepos.length > 0) {
      res.status(400).json({
        error: {
          code: 'UNKNOWN_REPO',
          message: `Unknown participating repositories: ${unknownRepos.join(', ')}`,
          unknown_repos: unknownRepos,
        },
      });
      return;
    }

    if (!checkWorkflowDagAcyclic(d.workflow_steps)) {
      res.status(400).json({
        error: {
          code: 'CYCLE_DETECTED',
          message: 'Platform integration workflow DAG contains a cycle',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f40-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      platformTrack: d.platform_track,
      sdkVersion: d.sdk_version,
      participatingRepos: d.participating_repos,
      workflowSteps: d.workflow_steps,
      standaloneGuaranteed: d.standalone_guaranteed,
      bootstrapMs: d.bootstrap_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.final_platform_integration.v1',
      '/api/v2/prod/platform-integration',
      tenantId,
      {
        id: item.id,
        platform_track: item.platform_track,
        sdk_version: item.sdk_version,
        contract_digest: item.contract_digest,
        bootstrap_ms: item.bootstrap_ms,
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

  router.patch('/bindings/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F40UpdateBindingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid platform integration binding update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    if (
      parsed.data.standalone_guaranteed !== undefined &&
      parsed.data.standalone_guaranteed !== true
    ) {
      res.status(400).json({
        error: {
          code: 'STANDALONE_GUARANTEE_REQUIRED',
          message:
            'Platform integration bindings must guarantee standalone operability',
        },
      });
      return;
    }

    if (parsed.data.participating_repos !== undefined) {
      const unknownRepos = validateParticipatingRepos(
        parsed.data.participating_repos
      );
      if (unknownRepos.length > 0) {
        res.status(400).json({
          error: {
            code: 'UNKNOWN_REPO',
            message: `Unknown participating repositories: ${unknownRepos.join(', ')}`,
            unknown_repos: unknownRepos,
          },
        });
        return;
      }
    }

    if (
      parsed.data.workflow_steps !== undefined &&
      !checkWorkflowDagAcyclic(parsed.data.workflow_steps)
    ) {
      res.status(400).json({
        error: {
          code: 'CYCLE_DETECTED',
          message: 'Platform integration workflow DAG contains a cycle',
        },
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      platformTrack: parsed.data.platform_track,
      sdkVersion: parsed.data.sdk_version,
      participatingRepos: parsed.data.participating_repos,
      workflowSteps: parsed.data.workflow_steps,
      standaloneGuaranteed: parsed.data.standalone_guaranteed,
      bootstrapMs: parsed.data.bootstrap_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Platform integration binding not found',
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
      sla_met: isBootstrapSlaMet(updated.bootstrap_ms),
    });
  });

  router.delete('/bindings/:id', async (req: Request, res: Response) => {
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
          message: 'Platform integration binding not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';

    if (id) {
      const item = await repo.getById(tenantId, id);
      if (!item) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Platform integration binding not found',
          },
        });
        return;
      }
      writeSseEvents(res, [
        {
          event: 'integration.binding',
          data: {
            id: item.id,
            platform_track: item.platform_track,
            sdk_version: item.sdk_version,
            contract_digest: item.contract_digest,
            step_count: item.workflow_steps_json.length,
          },
        },
        {
          event: 'integration.done',
          data: {
            id: item.id,
            status: item.status,
            bootstrap_ms: item.bootstrap_ms,
            sla_met: isBootstrapSlaMet(item.bootstrap_ms),
          },
        },
      ]);
      return;
    }

    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'integration.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          bindings: items.map((item) => ({
            id: item.id,
            platform_track: item.platform_track,
            sdk_version: item.sdk_version,
            status: item.status,
            contract_digest: item.contract_digest,
          })),
        },
      },
      {
        event: 'integration.done',
        data: {
          tenant_id: tenantId,
          count: items.length,
        },
      },
    ]);
  });

  return router;
}

export default createF40PlatformIntegrationRouter();
