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
import { F11TelemetrySloRepository } from '../../telemetry/otel/f11TelemetrySloRepository.js';

export const F11CreateTelemetryWindowSchema = z.object({
  service_name: z.string().trim().min(1).max(128),
  window_start: z.string().min(1),
  window_end: z.string().min(1),
  request_count: z.number().int().min(0).default(0),
  error_count: z.number().int().min(0).default(0),
  p95_latency_ms: z.number().min(0).default(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F11UpdateTelemetryWindowSchema = z.object({
  expected_version: z.number().int().min(1),
  request_count: z.number().int().min(0).optional(),
  error_count: z.number().int().min(0).optional(),
  p95_latency_ms: z.number().min(0).optional(),
  status: z.enum(['active', 'degraded', 'closed']).optional(),
});

export interface F11RouterDeps {
  repository?: F11TelemetrySloRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF11TelemetrySloRouter(deps: F11RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F11TelemetrySloRepository();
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
      feature: 'R14-F11',
      status: 'ok',
      degraded: false,
      schema: 'own14.telemetry.v1',
    });
  });

  router.use(authGuard);

  router.get('/windows', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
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

  router.get('/windows/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '');
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Telemetry window not found' },
      });
      return;
    }
    res.status(200).json({ item });
  });

  router.post('/windows', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F11CreateTelemetryWindowSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid telemetry window payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f11-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      serviceName: d.service_name,
      windowStart: d.window_start,
      windowEnd: d.window_end,
      requestCount: d.request_count,
      errorCount: d.error_count,
      p95LatencyMs: d.p95_latency_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.r07_telemetry_error_usage_metering_hook.v1',
      '/api/v2/telemetry-slo',
      tenantId,
      {
        id: item.id,
        service_name: item.service_name,
        sampled_rate: item.sampled_rate,
        anomaly_detected: item.anomaly_detected,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/windows/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F11UpdateTelemetryWindowSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid telemetry window update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '');
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      requestCount: parsed.data.request_count,
      errorCount: parsed.data.error_count,
      p95LatencyMs: parsed.data.p95_latency_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Telemetry window not found' },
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

  router.delete('/windows/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '');
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Telemetry window not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/windows/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '');
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Telemetry window not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'telemetry.window',
        data: { id: item.id, sampled_rate: item.sampled_rate },
      },
      {
        event: 'telemetry.done',
        data: { id: item.id, anomaly_detected: item.anomaly_detected },
      },
    ]);
  });

  return router;
}

export default createF11TelemetrySloRouter();
