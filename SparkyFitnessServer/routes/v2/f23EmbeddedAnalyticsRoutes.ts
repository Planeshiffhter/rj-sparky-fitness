import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  DEFAULT_EMBED_TOKEN_TTL_SEC,
  EMBED_RENDER_P95_SLA_MS,
  F23EmbeddedAnalyticsRepository,
} from '../../analytics/bi/f23EmbeddedAnalyticsRepository.js';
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

export const F23CreateScheduleSchema = z.object({
  dashboard_slug: z.string().trim().min(1).max(160),
  cron_expression: z.string().trim().min(1).max(64).default('0 8 * * 1'),
  render_p95_ms: z.number().int().min(0).max(60_000).default(120),
  ttl_sec: z
    .number()
    .int()
    .min(60)
    .max(3600)
    .default(DEFAULT_EMBED_TOKEN_TTL_SEC),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F23UpdateScheduleSchema = z.object({
  expected_version: z.number().int().min(1),
  dashboard_slug: z.string().trim().min(1).max(160).optional(),
  cron_expression: z.string().trim().min(1).max(64).optional(),
  render_p95_ms: z.number().int().min(0).max(60_000).optional(),
  status: z.enum(['active', 'paused', 'revoked']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const F23MintTokenSchema = z.object({
  expected_version: z.number().int().min(1),
  ttl_sec: z
    .number()
    .int()
    .min(60)
    .max(3600)
    .default(DEFAULT_EMBED_TOKEN_TTL_SEC),
});

export interface F23RouterDeps {
  repository?: F23EmbeddedAnalyticsRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function buildRenderSlaMeta(renderP95Ms: number): {
  render_p95_ms: number;
  target_p95_ms: number;
  within_sla: boolean;
} {
  return {
    render_p95_ms: renderP95Ms,
    target_p95_ms: EMBED_RENDER_P95_SLA_MS,
    within_sla: renderP95Ms < EMBED_RENDER_P95_SLA_MS,
  };
}

export function createF23EmbeddedAnalyticsRouter(
  deps: F23RouterDeps = {}
): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F23EmbeddedAnalyticsRepository(
      undefined,
      deps.authOptions?.signingSecret
    );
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
      feature: 'R14-F23',
      status: 'ok',
      degraded: false,
      schema: 'analytics.bi.v1',
      render_p95_sla_ms: EMBED_RENDER_P95_SLA_MS,
    });
  });

  router.use(authGuard);

  router.get('/schedules', async (req: Request, res: Response) => {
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
          message: 'Embedded analytics temporarily unavailable',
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
        sla: {
          target_p95_ms: EMBED_RENDER_P95_SLA_MS,
          all_within_sla: items.every(
            (i) => i.render_p95_ms < EMBED_RENDER_P95_SLA_MS
          ),
        },
      });
    } catch {
      const opened = resilience.recordFailure(tenantId);
      res.status(opened ? 503 : 200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
      });
    }
  });

  router.get('/schedules/:id', async (req: Request, res: Response) => {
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
          message: 'Embedded analytics temporarily unavailable',
        },
        degraded: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    try {
      const item = await repo.getById(tenantId, id);
      if (!item) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Report schedule not found' },
        });
        return;
      }
      res
        .status(200)
        .json({ item, sla: buildRenderSlaMeta(item.render_p95_ms) });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(503).json({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Failed to retrieve report schedule',
        },
        degraded: true,
      });
    }
  });

  router.post('/schedules', async (req: Request, res: Response) => {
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
          message: 'Embedded analytics temporarily unavailable',
        },
        degraded: true,
      });
      return;
    }
    const parsed = F23CreateScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid report schedule payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f23-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, embedToken, embedTokenExp } =
      await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        dashboardSlug: d.dashboard_slug,
        cronExpression: d.cron_expression,
        renderP95Ms: d.render_p95_ms,
        ttlSec: d.ttl_sec,
        payloadJson: d.metadata,
      });

    const event = buildCloudEvent(
      'com.vitatalent.r14.embedded_analytics_executive_dashboards.v1',
      '/api/v2/embedded-analytics',
      tenantId,
      {
        id: item.id,
        dashboard_slug: item.dashboard_slug,
        embed_token_jti: item.embed_token_jti,
        within_sla: item.render_p95_ms < EMBED_RENDER_P95_SLA_MS,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      embed_token: embedToken,
      embed_token_exp: embedTokenExp,
      idempotent_replay: idempotentReplay,
      sla: buildRenderSlaMeta(item.render_p95_ms),
      event,
    });
  });

  router.patch('/schedules/:id', async (req: Request, res: Response) => {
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
          message: 'Embedded analytics temporarily unavailable',
        },
        degraded: true,
      });
      return;
    }
    const parsed = F23UpdateScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid report schedule update payload',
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
      dashboardSlug: parsed.data.dashboard_slug,
      cronExpression: parsed.data.cron_expression,
      renderP95Ms: parsed.data.render_p95_ms,
      status: parsed.data.status,
      payloadJson: parsed.data.metadata,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Report schedule not found' },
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
    res
      .status(200)
      .json({ item: updated, sla: buildRenderSlaMeta(updated.render_p95_ms) });
  });

  router.post(
    '/schedules/:id/mint-token',
    async (req: Request, res: Response) => {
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
            message: 'Embedded analytics temporarily unavailable',
          },
          degraded: true,
        });
        return;
      }
      const parsed = F23MintTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid embed token mint payload',
            issues: parsed.error.issues,
          },
        });
        return;
      }
      const id = String(req.params.id ?? '').trim();
      const result = await repo.mintEmbedToken({
        tenantId,
        id,
        expectedVersion: parsed.data.expected_version,
        ttlSec: parsed.data.ttl_sec,
      });
      if (!result) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: { code: 'NOT_FOUND', message: 'Report schedule not found' },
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
        item: result.item,
        embed_token: result.embedToken,
        embed_token_exp: result.embedTokenExp,
        sla: buildRenderSlaMeta(result.item.render_p95_ms),
      });
    }
  );

  router.delete('/schedules/:id', async (req: Request, res: Response) => {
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
          message: 'Embedded analytics temporarily unavailable',
        },
        degraded: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Report schedule not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/schedules/:id/stream', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Report schedule not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'analytics.schedule',
        data: {
          id: item.id,
          dashboard_slug: item.dashboard_slug,
          sla: buildRenderSlaMeta(item.render_p95_ms),
        },
      },
      {
        event: 'analytics.done',
        data: { id: item.id, status: item.status },
      },
    ]);
  });

  return router;
}

export default createF23EmbeddedAnalyticsRouter();
