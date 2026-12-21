import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F61ClientProgressPdfRepository,
  F61_COACH_WEEKLY_USE_SLA_PCT,
  F61_DEFAULT_TEMPLATE_ID,
} from '../../coaching/reports/f61ClientProgressPdfRepository.js';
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

export const F61CreatePackSchema = z.object({
  client_label: z.string().min(1).max(255),
  template_id: z.string().min(1).max(64).default(F61_DEFAULT_TEMPLATE_ID),
  coach_weekly_use_pct: z.number().min(0).max(100).default(92),
  white_label_brand: z.string().min(1).max(128).default('default_pt'),
  r38_narrative_enabled: z.boolean().default(true),
  coach_token_scoped: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F61UpdatePackSchema = z.object({
  expected_version: z.number().int().min(1),
  coach_weekly_use_pct: z.number().min(0).max(100).optional(),
  white_label_brand: z.string().min(1).max(128).optional(),
  status: z.enum(['rendered', 'sla_breach', 'archived']).optional(),
});

export interface F61RouterDeps {
  repository?: F61ClientProgressPdfRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF61ClientProgressPdfRouter(
  deps: F61RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F61ClientProgressPdfRepository();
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
      feature: 'R14-F61',
      status: 'ok',
      degraded: false,
      schema: 'coaching.client_progress_pdf_packs.v1',
      default_template_id: F61_DEFAULT_TEMPLATE_ID,
      sla_target: `>= ${F61_COACH_WEEKLY_USE_SLA_PCT}% coach weekly use`,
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
        event: 'client_progress_pdf_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          default_template_id: F61_DEFAULT_TEMPLATE_ID,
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
          message: 'Client progress PDF packs circuit open',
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
          message: 'Client progress PDF pack not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.coach_weekly_use_pct) >= F61_COACH_WEEKLY_USE_SLA_PCT,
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
          message: 'Client progress PDF packs circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F61CreatePackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid client progress PDF pack payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!d.coach_token_scoped) {
      res.status(403).json({
        error: {
          code: 'COACH_SCOPED_TOKEN_REQUIRED',
          message:
            'R22 coach-scoped token is required to generate client PDF packs',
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
      (req.header('Idempotency-Key') ?? '').trim() || `f61-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      clientLabel: d.client_label,
      templateId: d.template_id,
      coachWeeklyUsePct: d.coach_weekly_use_pct,
      whiteLabelBrand: d.white_label_brand,
      r38NarrativeEnabled: d.r38_narrative_enabled,
      coachTokenScoped: d.coach_token_scoped,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.client_progress_pdf_packs.v1',
      '/api/v2/prod/client-progress-pdf-packs',
      tenantId,
      {
        id: item.id,
        template_id: item.template_id,
        white_label_brand: item.white_label_brand,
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
    const parsed = F61UpdatePackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid client progress PDF pack update payload',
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
      coachWeeklyUsePct: parsed.data.coach_weekly_use_pct,
      whiteLabelBrand: parsed.data.white_label_brand,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Client progress PDF pack not found',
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
          message: 'Client progress PDF pack not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
