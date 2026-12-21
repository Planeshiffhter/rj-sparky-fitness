import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  AGENT_SPINUP_SLA_MS,
  F35AutonomousAgentRepository,
  MAX_AGENT_STEPS_LIMIT,
  isAgentSpinupSlaMet,
  isWithinStepBudget,
  validatePlanAcyclic,
} from '../../ai/autonomous-v2/f35AutonomousAgentRepository.js';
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

export const F35AgentPlanStepSchema = z.object({
  id: z.string().trim().min(1).max(128),
  depends_on: z.array(z.string().trim().min(1).max(128)).optional(),
  action: z.string().trim().min(1).max(255),
});

export const F35CreateAgentRunSchema = z.object({
  plan_key: z.string().trim().min(1).max(160),
  max_steps: z.number().int().min(1).max(MAX_AGENT_STEPS_LIMIT).default(10),
  steps: z.array(F35AgentPlanStepSchema).default([]),
  spinup_ms: z.number().int().min(0).default(400),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F35UpdateAgentRunSchema = z.object({
  expected_version: z.number().int().min(1),
  max_steps: z.number().int().min(1).max(MAX_AGENT_STEPS_LIMIT).optional(),
  steps: z.array(F35AgentPlanStepSchema).optional(),
  spinup_ms: z.number().int().min(0).optional(),
  status: z.enum(['ready', 'completed', 'sla_breach', 'halted']).optional(),
});

export interface F35RouterDeps {
  repository?: F35AutonomousAgentRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF35AutonomousAgentRouter(
  deps: F35RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F35AutonomousAgentRepository();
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
      feature: 'R14-F35',
      status: 'ok',
      degraded: false,
      schema: 'ai.autonomous_v2.v1',
      sla_target: `< ${AGENT_SPINUP_SLA_MS}ms sandbox spin-up SLA`,
    });
  });

  router.use(authGuard);

  router.get('/runs', async (req: Request, res: Response) => {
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
          message: 'Autonomous agent circuit open',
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

  router.get('/runs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Autonomous agent run not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isAgentSpinupSlaMet(item.spinup_ms),
    });
  });

  router.post('/runs', async (req: Request, res: Response) => {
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
          message: 'Autonomous agent circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F35CreateAgentRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid autonomous agent run payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!isWithinStepBudget(d.steps, d.max_steps)) {
      res.status(400).json({
        error: {
          code: 'STEP_BUDGET_EXCEEDED',
          message: `Plan steps (${d.steps.length}) exceed max_steps (${d.max_steps})`,
        },
      });
      return;
    }
    if (!validatePlanAcyclic(d.steps)) {
      res.status(400).json({
        error: {
          code: 'CYCLE_DETECTED',
          message: 'Plan execution DAG contains a cycle',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f35-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      planKey: d.plan_key,
      maxSteps: d.max_steps,
      steps: d.steps,
      spinupMs: d.spinup_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.self_optimizing_autonomous_domain_agent_v2.v1',
      '/api/v2/prod/autonomous-agent',
      tenantId,
      {
        id: item.id,
        plan_key: item.plan_key,
        max_steps: item.max_steps,
        plan_digest: item.plan_digest,
        spinup_ms: item.spinup_ms,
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

  router.patch('/runs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F35UpdateAgentRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid autonomous agent run update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    if (
      parsed.data.steps !== undefined ||
      parsed.data.max_steps !== undefined
    ) {
      const existing = await repo.getById(tenantId, id);
      if (!existing) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Autonomous agent run not found',
          },
        });
        return;
      }
      const nextSteps = parsed.data.steps ?? existing.steps_json;
      const nextMaxSteps = parsed.data.max_steps ?? existing.max_steps;
      if (!isWithinStepBudget(nextSteps, nextMaxSteps)) {
        res.status(400).json({
          error: {
            code: 'STEP_BUDGET_EXCEEDED',
            message: `Plan steps (${nextSteps.length}) exceed max_steps (${nextMaxSteps})`,
          },
        });
        return;
      }
      if (!validatePlanAcyclic(nextSteps)) {
        res.status(400).json({
          error: {
            code: 'CYCLE_DETECTED',
            message: 'Plan execution DAG contains a cycle',
          },
        });
        return;
      }
    }

    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      maxSteps: parsed.data.max_steps,
      steps: parsed.data.steps,
      spinupMs: parsed.data.spinup_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Autonomous agent run not found',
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
      sla_met: isAgentSpinupSlaMet(updated.spinup_ms),
    });
  });

  router.delete('/runs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Autonomous agent run not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/runs/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Autonomous agent run not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'agent.run',
        data: {
          id: item.id,
          plan_key: item.plan_key,
          max_steps: item.max_steps,
          plan_digest: item.plan_digest,
          step_count: item.steps_json.length,
        },
      },
      {
        event: 'agent.done',
        data: {
          id: item.id,
          status: item.status,
          spinup_ms: item.spinup_ms,
          sla_met: isAgentSpinupSlaMet(item.spinup_ms),
        },
      },
    ]);
  });

  return router;
}

export default createF35AutonomousAgentRouter();
