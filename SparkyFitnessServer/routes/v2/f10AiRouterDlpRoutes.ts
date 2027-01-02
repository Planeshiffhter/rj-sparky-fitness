import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  F10AiRouterDlpRepository,
  ReplayConflict,
} from '../../ai/router/f10AiRouterDlpRepository.js';

import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
export const standaloneWorkbench = true;
export const F10CreateTraceSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(16000),
  task_type: z
    .enum([
      'chat',
      'coaching',
      'nutrition',
      'summarization',
      'reasoning',
      'clinical',
      'code',
      'analysis',
      'general',
    ])
    .default('general'),
  latency_budget_ms: z.number().int().min(50).max(60000).default(1500),
  max_cost_microusd: z.number().int().min(50).max(1000000).default(2000),
});
const reviewSchema = z.strictObject({
  expected_version: z.int().positive(),
  reviewed: z.literal(true),
});
export const F10ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export interface F10AiRouterDlpRouterDeps {
  repository?: F10AiRouterDlpRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.r38_unified_ai_router_dlp_guardrails.v1';

export function createF10AiRouterDlpRouter(
  deps: F10AiRouterDlpRouterDeps = {}
): Router {
  const router = Router();
  const repo = deps.repository ?? new F10AiRouterDlpRepository();
  const resilience = deps.resilience ?? new TenantResilienceController();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const readGuard = createProdAuthGuard({
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
    requiredRoles: ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

  router.param('id', (_req, res, next, id) => {
    if (!z.uuid().safeParse(id).success) {
      res.status(400).json({ error: { code: 'INVALID_ID' } });
      return;
    }
    next();
  });
  router.get(
    '/healthz',
    readGuard,
    (req: AuthenticatedProdRequest, res: Response) => {
      const tenantId = req.prodPrincipal?.tenantId ?? '';
      const degraded = resilience.isTenantDegraded(tenantId);
      res.status(200).json({
        feature: 'R14-F10',
        module: 'r38-unified-ai-router-dlp-guardrails',
        status: degraded ? 'degraded' : 'healthy',
        circuit_open: resilience.isCircuitOpen(tenantId),
        degraded,
      });
    }
  );

  router.get(
    '/traces',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal?.tenantId ?? '';
      const parsedQuery = F10ListQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            details: parsedQuery.error.flatten(),
          },
        });
        return;
      }
      try {
        const items = await repo.listByTenant(
          tenantId,
          parsedQuery.data.limit ?? 50
        );
        res.status(200).json({ data: items, count: items.length });
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to list AI routing traces.',
          },
        });
      }
    }
  );

  router.get(
    '/traces/:id',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal?.tenantId ?? '';
      const id = String(req.params.id ?? '');
      try {
        const row = await repo.getById(tenantId, id);
        if (!row) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'AI routing trace not found.',
            },
          });
          return;
        }
        res.status(200).json({ data: row });
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to load AI routing trace.',
          },
        });
      }
    }
  );

  router.post(
    '/traces',
    writeGuard,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const p = req.prodPrincipal!;
      const parsed = F10CreateTraceSchema.safeParse(req.body);
      const key = req.header('idempotency-key')?.trim() ?? randomUUID();
      if (!parsed.success || key.length < 1 || key.length > 255) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Check the routing request.',
          },
        });
        return;
      }
      try {
        const result = await repo.createOrReplayTrace(
          p.tenantId,
          key,
          parsed.data,
          resilience.isTenantDegraded(p.tenantId)
        );
        const row = result.row;
        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          '/api/v2/ai-router-dlp',
          row.id,
          {
            status: row.status,
            model: row.selected_model,
            redactions: row.pii_redaction_count,
          }
        );
        res.status(result.replayed ? 200 : 201).json({
          idempotent_replay: result.replayed,
          data: {
            ...row,
            ...('answer' in result ? { answer: result.answer } : {}),
          },
          dlp: {
            redactions: row.pii_redaction_count,
            categories: row.pii_categories,
          },
          cloud_event: event,
        });
      } catch (error) {
        if (error instanceof ReplayConflict) {
          res.status(409).json({
            error: {
              code: 'REPLAY_CONFLICT',
              message: 'The request key has already been used.',
            },
          });
          return;
        }
        resilience.recordFailure(p.tenantId);
        res.status(503).json({
          error: {
            code: 'UNAVAILABLE',
            message: 'Unable to store routing decision.',
          },
        });
      }
    }
  );
  router.patch(
    '/traces/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const tenant = req.prodPrincipal!.tenantId,
        id = String(req.params.id);
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR' } });
        return;
      }
      const row = await repo.review(tenant, id, parsed.data.expected_version);
      if (!row) {
        const exists = await repo.getById(tenant, id);
        res
          .status(exists ? 409 : 404)
          .json({ error: { code: exists ? 'VERSION_CONFLICT' : 'NOT_FOUND' } });
        return;
      }
      res.json({ data: row });
    }
  );
  router.delete(
    '/traces/:id',
    writeGuard,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal?.tenantId ?? '';
      const id = String(req.params.id ?? '');

      if (!resilience.consumeRateToken(tenantId)) {
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            message: 'Per-tenant AI router DLP rate limit exceeded.',
          },
        });
        return;
      }

      try {
        const deleted = await repo.softDelete(tenantId, id);
        if (!deleted) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'AI routing trace not found.',
            },
          });
          return;
        }
        res.status(200).json({ deleted: true, id });
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to delete AI routing trace.',
          },
        });
      }
    }
  );

  router.get(
    '/traces/:id/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal?.tenantId ?? '';
      const id = String(req.params.id ?? '');
      try {
        const trace = await repo.getById(tenantId, id);
        if (!trace) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'AI routing trace not found.',
            },
          });
          return;
        }
        streamSnapshot(
          req,
          res,
          'f10',
          [trace.id, trace.version, trace.status],
          [
            {
              event: 'dlp_audit',
              data: {
                trace_id: trace.id,
                tenant_id: tenantId,
                redactions: trace.pii_redaction_count,
                categories: trace.pii_categories,
              },
            },
            {
              event: 'routing_decision',
              data: {
                trace_id: trace.id,
                selected_model: trace.selected_model,
                estimated_cost_microusd: trace.estimated_cost_microusd,
                degraded_fallback: trace.degraded_fallback,
                status: trace.status,
              },
            },
            {
              event: 'complete',
              data: {
                trace_id: trace.id,
                version: trace.version,
                audit_checksum: trace.audit_checksum,
              },
            },
          ]
        );
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to stream AI routing trace.',
          },
        });
      }
    }
  );

  return router;
}

export default createF10AiRouterDlpRouter();
