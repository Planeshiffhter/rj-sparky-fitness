import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F76WhiteLabelGymRepository,
  F76_DEFAULT_MONTHLY_FEE_USD,
  F76_GYM_COUNT_SLA,
} from '../../b2b/whitelabel/f76WhiteLabelGymRepository.js';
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

export const F76CreateGymSchema = z.object({
  gym_brand_name: z.string().min(1).max(255),
  custom_domain: z.string().min(1).max(255),
  theme_primary_hex: z.string().min(4).max(16).default('#0F766E'),
  r22_tenant_isolated: z.boolean().default(true),
  pwa_wrapper_enabled: z.boolean().default(true),
  active_white_label_gyms_count: z.number().int().min(0).default(320),
  monthly_fee_usd: z.number().min(0).default(F76_DEFAULT_MONTHLY_FEE_USD),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F76UpdateGymSchema = z.object({
  expected_version: z.number().int().min(1),
  theme_primary_hex: z.string().min(4).max(16).optional(),
  active_white_label_gyms_count: z.number().int().min(0).optional(),
  status: z.enum(['active', 'sla_breach', 'suspended']).optional(),
});

export interface F76RouterDeps {
  repository?: F76WhiteLabelGymRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF76WhiteLabelGymRouter(deps: F76RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F76WhiteLabelGymRepository();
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
      feature: 'R14-F76',
      status: 'ok',
      degraded: false,
      schema: 'b2b.whitelabel_gym_studio.v1',
      sla_target: `>= ${F76_GYM_COUNT_SLA} white-label gyms`,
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
        event: 'whitelabel_gym_snapshot',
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
          message: 'White-label gym studio circuit open',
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
        error: { code: 'NOT_FOUND', message: 'White-label gym not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.active_white_label_gyms_count) >= F76_GYM_COUNT_SLA,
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
          message: 'White-label gym studio circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F76CreateGymSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid white-label gym payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!d.r22_tenant_isolated) {
      res.status(403).json({
        error: {
          code: 'TENANT_ISOLATION_REQUIRED',
          message:
            'R22 tenant-isolated PostgreSQL partitioning is required for white-label gyms',
        },
      });
      return;
    }
    if (!d.custom_domain.includes('.')) {
      res.status(400).json({
        error: {
          code: 'INVALID_CUSTOM_DOMAIN',
          message: 'Custom domain must be a valid FQDN',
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
      (req.header('Idempotency-Key') ?? '').trim() || `f76-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      gymBrandName: d.gym_brand_name,
      customDomain: d.custom_domain,
      themePrimaryHex: d.theme_primary_hex,
      r22TenantIsolated: d.r22_tenant_isolated,
      pwaWrapperEnabled: d.pwa_wrapper_enabled,
      activeWhiteLabelGymsCount: d.active_white_label_gyms_count,
      monthlyFeeUsd: d.monthly_fee_usd,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.whitelabel_gym_studio.v1',
      '/api/v2/prod/whitelabel-gym-studio',
      tenantId,
      {
        id: item.id,
        custom_domain: item.custom_domain,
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
    const parsed = F76UpdateGymSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid white-label gym update payload',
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
      themePrimaryHex: parsed.data.theme_primary_hex,
      activeWhiteLabelGymsCount: parsed.data.active_white_label_gyms_count,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'White-label gym not found' },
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
        error: { code: 'NOT_FOUND', message: 'White-label gym not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
