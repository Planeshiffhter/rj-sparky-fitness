import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F80AutonomousNlExecRepository,
  F80_EXEC_LATENCY_SLA_MS,
} from '../../ai/autonomous/f80AutonomousNlExecRepository.js';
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

export const F80CreateExecSchema = z.object({
  tool_action: z.enum([
    'sync_garmin_biometrics',
    'log_meal_photo_macros',
    'trigger_ha_wellness_scene',
    'adapt_training_block',
    'export_clinician_summary',
  ]),
  natural_language_intent: z.string(),
  r38_private_model_routed: z.boolean().default(true),
  r03_durable_cron_enabled: z.boolean().default(false),
  execution_latency_ms: z.number().int().min(0).default(450),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F80UpdateExecSchema = z.object({
  expected_version: z.number().int().min(1),
  execution_latency_ms: z.number().int().min(0).optional(),
  r03_durable_cron_enabled: z.boolean().optional(),
  status: z.enum(['executed', 'sla_breach', 'blocked']).optional(),
});

export interface F80RouterDeps {
  repository?: F80AutonomousNlExecRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF80AutonomousNlExecRouter(
  deps: F80RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F80AutonomousNlExecRepository();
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
      feature: 'R14-F80',
      status: 'ok',
      degraded: false,
      schema: 'ai.autonomous_nl_execution.v1',
      sla_target: `<= ${F80_EXEC_LATENCY_SLA_MS}ms execution latency`,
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
    const items = await repo.listByTenant(tenantId, 10);
    writeSseEvents(res, [
      {
        event: 'autonomous_nl_exec_snapshot',
        data: { tenant_id: tenantId, count: items.length, items },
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
          message: 'Autonomous NL execution circuit open',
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
          message: 'Autonomous NL execution not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.execution_latency_ms) <= F80_EXEC_LATENCY_SLA_MS,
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
          message: 'Autonomous NL execution circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F80CreateExecSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid autonomous NL execution payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.r38_private_model_routed !== true) {
      res.status(403).json({
        error: {
          code: 'PRIVATE_MODEL_ROUTING_REQUIRED',
          message:
            'Autonomous NL execution must be routed through an R38 private model',
        },
      });
      return;
    }
    if (d.natural_language_intent.trim().length < 5) {
      res.status(400).json({
        error: {
          code: 'INTENT_TOO_SHORT',
          message:
            'natural_language_intent must be at least 5 non-whitespace characters',
        },
      });
      return;
    }

    const signingSecret =
      deps.authOptions?.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.SESSION_SECRET ??
      '';
    if (signingSecret.length === 0) {
      res.status(500).json({
        error: {
          code: 'SIGNING_SECRET_MISSING',
          message: 'Server signing secret is not configured',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f80-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      toolAction: d.tool_action,
      naturalLanguageIntent: d.natural_language_intent.trim(),
      r38PrivateModelRouted: d.r38_private_model_routed,
      r03DurableCronEnabled: d.r03_durable_cron_enabled,
      executionLatencyMs: d.execution_latency_ms,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.autonomous_nl_execution.v1',
      '/api/v2/prod/autonomous-nl-execution',
      tenantId,
      {
        id: item.id,
        tool_action: item.tool_action,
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

  router.patch('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F80UpdateExecSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid autonomous NL execution update payload',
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
      executionLatencyMs: parsed.data.execution_latency_ms,
      r03DurableCronEnabled: parsed.data.r03_durable_cron_enabled,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Autonomous NL execution not found',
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
          message: 'Autonomous NL execution not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
