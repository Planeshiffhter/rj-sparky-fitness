import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F74WellnessMcpRepository,
  F74_ADOPTION_SLA_PCT,
} from '../../agents/mcp/f74WellnessMcpRepository.js';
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

export const F74CreateGrantSchema = z.object({
  agent_client_name: z.string().min(1).max(160),
  metric_scope_list: z.array(z.string().min(1)).min(1),
  r22_oauth_scoped: z.boolean().default(true),
  r38_firewall_passed: z.boolean().default(true),
  pro_mcp_adoption_pct: z.number().min(0).max(100).default(18),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F74UpdateGrantSchema = z.object({
  expected_version: z.number().int().min(1),
  metric_scope_list: z.array(z.string().min(1)).min(1).optional(),
  pro_mcp_adoption_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['active', 'sla_breach', 'revoked']).optional(),
});

export interface F74RouterDeps {
  repository?: F74WellnessMcpRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF74WellnessMcpRouter(deps: F74RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F74WellnessMcpRepository();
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
      feature: 'R14-F74',
      status: 'ok',
      degraded: false,
      schema: 'agents.personal_wellness_mcp.v1',
      sla_target: `>= ${F74_ADOPTION_SLA_PCT}% Pro MCP adoption`,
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
        event: 'wellness_mcp_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_pct: F74_ADOPTION_SLA_PCT,
          items,
        },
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
          message: 'Personal wellness MCP circuit open',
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
        error: { code: 'NOT_FOUND', message: 'Wellness MCP grant not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.pro_mcp_adoption_pct) >= F74_ADOPTION_SLA_PCT,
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
          message: 'Personal wellness MCP circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F74CreateGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid personal wellness MCP grant payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.r22_oauth_scoped !== true) {
      res.status(403).json({
        error: {
          code: 'GRANULAR_OAUTH_SCOPE_REQUIRED',
          message:
            'R22 granular OAuth scoping is required for personal wellness MCP grants',
        },
      });
      return;
    }
    if (d.r38_firewall_passed !== true) {
      res.status(400).json({
        error: {
          code: 'MCP_SCHEMA_GUARD_BLOCKED',
          message:
            'R38 schema firewall check must pass before issuing an MCP grant',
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
      (req.header('Idempotency-Key') ?? '').trim() || `f74-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      agentClientName: d.agent_client_name,
      metricScopeList: d.metric_scope_list,
      r22OauthScoped: d.r22_oauth_scoped,
      r38FirewallPassed: d.r38_firewall_passed,
      proMcpAdoptionPct: d.pro_mcp_adoption_pct,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.personal_wellness_mcp.v1',
      '/api/v2/prod/personal-wellness-mcp',
      tenantId,
      {
        id: item.id,
        agent_client_name: item.agent_client_name,
        metric_scope_list: item.metric_scope_list,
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
    const parsed = F74UpdateGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid personal wellness MCP update payload',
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
      metricScopeList: parsed.data.metric_scope_list,
      proMcpAdoptionPct: parsed.data.pro_mcp_adoption_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Wellness MCP grant not found' },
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
        error: { code: 'NOT_FOUND', message: 'Wellness MCP grant not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
