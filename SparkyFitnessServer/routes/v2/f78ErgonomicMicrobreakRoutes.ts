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
  F78ErgonomicMicrobreakRepository,
  F78_WEEKLY_DAU_SLA_PCT,
} from '../../wellness/ergonomics/f78ErgonomicMicrobreakRepository.js';

export const F78CreateMicrobreakSchema = z.object({
  drill_name: z.string().trim().min(1).max(160),
  local_only_idle_detection: z.boolean().default(true),
  calendar_quiet_hours_respected: z.boolean().default(true),
  weekly_b2b_dau_pct: z.number().min(0).max(100).default(72),
  break_duration_seconds: z.number().int().min(15).max(1800).default(120),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F78UpdateMicrobreakSchema = z.object({
  expected_version: z.number().int().min(1),
  weekly_b2b_dau_pct: z.number().min(0).max(100).optional(),
  break_duration_seconds: z.number().int().min(15).max(1800).optional(),
  status: z.enum(['scheduled', 'sla_breach', 'snoozed']).optional(),
});

export interface F78RouterDeps {
  repository?: F78ErgonomicMicrobreakRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF78ErgonomicMicrobreakRouter(
  deps: F78RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F78ErgonomicMicrobreakRepository();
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
      feature: 'R14-F78',
      status: 'ok',
      degraded: false,
      schema: 'wellness.ergonomic_microbreaks.v1',
      sla_target: `>= ${F78_WEEKLY_DAU_SLA_PCT}% weekly B2B DAU`,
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
        event: 'ergonomic_microbreak_snapshot',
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
          message: 'Ergonomic micro-break circuit open',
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
          message: 'Ergonomic micro-break not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.weekly_b2b_dau_pct) >= F78_WEEKLY_DAU_SLA_PCT,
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
          message: 'Ergonomic micro-break circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F78CreateMicrobreakSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid ergonomic micro-break payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.local_only_idle_detection !== true) {
      res.status(400).json({
        error: {
          code: 'LOCAL_IDLE_DETECTION_REQUIRED',
          message:
            'Local-only idle detection must be enabled to protect desk-worker privacy',
        },
      });
      return;
    }
    if (d.calendar_quiet_hours_respected !== true) {
      res.status(400).json({
        error: {
          code: 'QUIET_HOURS_VIOLATION',
          message:
            'Calendar quiet hours must be respected when scheduling ergonomic micro-breaks',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f78-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      drillName: d.drill_name,
      localOnlyIdleDetection: d.local_only_idle_detection,
      calendarQuietHoursRespected: d.calendar_quiet_hours_respected,
      weeklyB2bDauPct: d.weekly_b2b_dau_pct,
      breakDurationSeconds: d.break_duration_seconds,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.ergonomic_microbreaks.v1',
      '/api/v2/prod/ergonomic-microbreaks',
      tenantId,
      {
        id: item.id,
        drill_name: item.drill_name,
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
    const parsed = F78UpdateMicrobreakSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid ergonomic micro-break update payload',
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
      weeklyB2bDauPct: parsed.data.weekly_b2b_dau_pct,
      breakDurationSeconds: parsed.data.break_duration_seconds,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Ergonomic micro-break not found',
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
          message: 'Ergonomic micro-break not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
