import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  computeSha256Hex,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  F10AiRouterDlpRepository,
  redactSensitivePii,
  selectParetoModel,
} from '../../ai/router/f10AiRouterDlpRepository.js';

export const F10CreateTraceSchema = z.object({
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
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const F10UpdateTraceSchema = z.object({
  expected_version: z.number().int().positive(),
  status: z.enum(['routed', 'completed', 'degraded', 'blocked']).optional(),
  selected_model: z.string().trim().min(1).max(128).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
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
      const startedMs = Date.now();
      const tenantId = req.prodPrincipal?.tenantId ?? '';

      if (!resilience.consumeRateToken(tenantId)) {
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            message: 'Per-tenant AI router DLP rate limit exceeded.',
          },
        });
        return;
      }

      const parsed = F10CreateTraceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            details: parsed.error.flatten(),
          },
        });
        return;
      }

      const idempotencyKey =
        req.header('idempotency-key')?.trim() || `auto-${randomUUID()}`;

      // Run deterministic DLP redaction BEFORE any storage or routing
      const dlpResult = redactSensitivePii(parsed.data.prompt);
      const pareto = selectParetoModel(
        parsed.data.task_type,
        parsed.data.latency_budget_ms,
        parsed.data.max_cost_microusd
      );

      const tenantDegraded =
        resilience.isCircuitOpen(tenantId) ||
        resilience.isTenantDegraded(tenantId);
      const selectedModel = tenantDegraded
        ? 'gemini-2.5-flash-lite'
        : pareto.model;
      const estimatedCostMicrousd = tenantDegraded
        ? 180
        : pareto.estimatedCostMicrousd;
      const degradedFallback = tenantDegraded || pareto.degradedFallback;
      const status = degradedFallback ? 'degraded' : 'routed';

      const auditChecksum = computeSha256Hex({
        tenantId,
        idempotencyKey,
        taskType: parsed.data.task_type,
        sanitizedPrompt: dlpResult.sanitized,
        piiRedactionCount: dlpResult.redactions,
        piiCategories: dlpResult.categories,
        selectedModel,
        estimatedCostMicrousd,
        degradedFallback,
      });

      try {
        const { row, replayed } = await repo.createOrReplayTrace({
          tenantId,
          idempotencyKey,
          taskType: parsed.data.task_type,
          sanitizedPrompt: dlpResult.sanitized,
          piiRedactionCount: dlpResult.redactions,
          piiCategories: dlpResult.categories,
          selectedModel,
          latencyBudgetMs: parsed.data.latency_budget_ms,
          maxCostMicrousd: parsed.data.max_cost_microusd,
          estimatedCostMicrousd,
          degradedFallback,
          status,
          metadataJson: parsed.data.metadata ?? {},
          auditChecksum,
        });

        if (replayed) {
          res.status(200).json({
            idempotent_replay: true,
            data: row,
            dlp: {
              redactions: row.pii_redaction_count,
              categories: row.pii_categories,
            },
            latency_ms: Date.now() - startedMs,
          });
          return;
        }

        const cloudEvent = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          '/api/v2/ai-router-dlp',
          row.id,
          {
            tenant_id: tenantId,
            task_type: row.task_type,
            selected_model: row.selected_model,
            pii_redaction_count: row.pii_redaction_count,
            pii_categories: row.pii_categories,
            estimated_cost_microusd: row.estimated_cost_microusd,
            degraded_fallback: row.degraded_fallback,
            audit_checksum: row.audit_checksum,
          }
        );

        res.status(201).json({
          idempotent_replay: false,
          data: row,
          dlp: {
            redactions: row.pii_redaction_count,
            categories: row.pii_categories,
          },
          cloud_event: cloudEvent,
          latency_ms: Date.now() - startedMs,
        });
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to persist AI routing trace.',
          },
        });
      }
    }
  );

  router.patch(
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

      const parsed = F10UpdateTraceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            details: parsed.error.flatten(),
          },
        });
        return;
      }

      try {
        const existing = await repo.getById(tenantId, id);
        if (!existing) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'AI routing trace not found.',
            },
          });
          return;
        }

        const auditChecksum = computeSha256Hex({
          id,
          tenantId,
          expectedVersion: parsed.data.expected_version,
          status: parsed.data.status ?? existing.status,
          selectedModel: parsed.data.selected_model ?? existing.selected_model,
          metadataJson: parsed.data.metadata ?? existing.metadata_json,
        });

        const updated = await repo.updateWithOptimisticLock({
          id,
          tenantId,
          expectedVersion: parsed.data.expected_version,
          status: parsed.data.status,
          selectedModel: parsed.data.selected_model,
          metadataJson: parsed.data.metadata,
          auditChecksum,
        });

        if (!updated) {
          res.status(409).json({
            error: {
              code: 'VERSION_CONFLICT',
              message: 'AI routing trace version mismatch.',
            },
          });
          return;
        }

        res.status(200).json({ data: updated });
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Unable to update AI routing trace.',
          },
        });
      }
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
        writeSseEvents(res, [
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
        ]);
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
