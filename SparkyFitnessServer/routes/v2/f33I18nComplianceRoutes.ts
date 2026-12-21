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
  F33I18nComplianceRepository,
  F33_MAX_BUNDLE_GZIP_BYTES,
} from '../../ux/i18n/f33I18nComplianceRepository.js';

export const F33CreateBundleSchema = z.object({
  locale_code: z.string().trim().min(2).max(32),
  direction: z.enum(['ltr', 'rtl']).optional(),
  region_compliance_profile: z.string().trim().min(1).max(64).default('gdpr'),
  bundle_gzip_bytes: z.number().int().min(0).default(4096),
  overrides: z.record(z.string(), z.unknown()).default({}),
});

export const F33UpdateBundleSchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(['published', 'sla_breach', 'draft']).optional(),
  direction: z.enum(['ltr', 'rtl']).optional(),
  region_compliance_profile: z.string().trim().min(1).max(64).optional(),
  bundle_gzip_bytes: z.number().int().min(0).optional(),
});

export interface F33RouterDeps {
  repository?: F33I18nComplianceRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF33I18nComplianceRouter(
  deps: F33RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F33I18nComplianceRepository();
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
      feature: 'R14-F33',
      status: 'ok',
      degraded: false,
      schema: 'ux.i18n.v1',
      sla_target: `< ${F33_MAX_BUNDLE_GZIP_BYTES} bytes gzipped per locale bundle`,
    });
  });

  router.use(authGuard);

  router.get('/bundles', async (req: Request, res: Response) => {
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
          message: 'i18n compliance circuit open',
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

  router.get('/bundles/:id', async (req: Request, res: Response) => {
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
          message: 'i18n override bundle not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.bundle_gzip_bytes < F33_MAX_BUNDLE_GZIP_BYTES,
    });
  });

  router.post('/bundles', async (req: Request, res: Response) => {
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
          message: 'i18n compliance circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F33CreateBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid i18n override bundle payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f33-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      localeCode: d.locale_code,
      direction: d.direction,
      regionComplianceProfile: d.region_compliance_profile,
      bundleGzipBytes: d.bundle_gzip_bytes,
      payloadJson: d.overrides,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.f33_i18n_rtl_regional_compliance_pack.v1',
      '/api/v2/prod/i18n-compliance',
      tenantId,
      {
        id: item.id,
        locale_code: item.locale_code,
        direction: item.direction,
        region_compliance_profile: item.region_compliance_profile,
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

  router.patch('/bundles/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F33UpdateBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid i18n override bundle update payload',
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
      status: parsed.data.status,
      direction: parsed.data.direction,
      regionComplianceProfile: parsed.data.region_compliance_profile,
      bundleGzipBytes: parsed.data.bundle_gzip_bytes,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'i18n override bundle not found',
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
      sla_met: updated.bundle_gzip_bytes < F33_MAX_BUNDLE_GZIP_BYTES,
    });
  });

  router.delete('/bundles/:id', async (req: Request, res: Response) => {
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
          message: 'i18n override bundle not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/bundles/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'i18n override bundle not found',
        },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'i18n.bundle_loaded',
        data: {
          id: item.id,
          locale_code: item.locale_code,
          direction: item.direction,
          region_compliance_profile: item.region_compliance_profile,
        },
      },
      {
        event: 'i18n.done',
        data: { id: item.id, status: item.status },
      },
    ]);
  });

  return router;
}

export default createF33I18nComplianceRouter();
