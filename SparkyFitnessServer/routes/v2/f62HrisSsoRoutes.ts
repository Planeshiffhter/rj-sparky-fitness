import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F62HrisSsoRepository,
  F62_MAX_CONNECTOR_RETRIES,
  F62_ONBOARDING_SLA_MINUTES,
} from '../../enterprise/hris/f62HrisSsoRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F62CreateProvisioningSchema = z.object({
  hris_provider: z.enum(['workday', 'okta', 'bamboohr']),
  protocol_mode: z.enum(['scim_2_0', 'oidc']),
  synced_member_count: z.number().int().min(0).max(1_000_000),
  onboarding_minutes: z.number().min(0).max(1440),
  pii_minimized: z.boolean().default(false),
  connector_retry_count: z.number().int().min(0).default(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F62UpdateProvisioningSchema = z.object({
  expected_version: z.number().int().min(1),
  synced_member_count: z.number().int().min(0).max(1_000_000).optional(),
  onboarding_minutes: z.number().min(0).max(1440).optional(),
  connector_retry_count: z
    .number()
    .int()
    .min(0)
    .max(F62_MAX_CONNECTOR_RETRIES)
    .optional(),
  status: z.enum(['synced', 'sla_breach', 'retrying']).optional(),
});

export interface F62RouterDeps {
  repository?: F62HrisSsoRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF62HrisSsoRouter(deps: F62RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F62HrisSsoRepository();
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
      feature: 'R14-F62',
      status: 'ok',
      degraded: false,
      schema: 'enterprise.hris_sso_provisioning.v1',
      sla_target: '< 15m org onboarding',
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
        event: 'hris_sso_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target: '< 15m org onboarding',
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
          message: 'HRIS & SSO auto-provisioning circuit open',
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
          message: 'HRIS & SSO provisioning record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.onboarding_minutes) < F62_ONBOARDING_SLA_MINUTES,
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
          message: 'HRIS & SSO auto-provisioning circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F62CreateProvisioningSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid HRIS & SSO provisioning payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.pii_minimized !== true) {
      res.status(400).json({
        error: {
          code: 'ZERO_PII_SYNC_REQUIRED',
          message:
            'HRIS & SSO provisioning requires pii_minimized to be true for zero-PII sync',
        },
      });
      return;
    }
    if (d.connector_retry_count > F62_MAX_CONNECTOR_RETRIES) {
      res.status(400).json({
        error: {
          code: 'RETRY_LIMIT_EXCEEDED',
          message: `Connector retry count cannot exceed ${F62_MAX_CONNECTOR_RETRIES}`,
        },
      });
      return;
    }

    const signingSecret =
      deps.authOptions?.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.SESSION_SECRET ??
      '';
    if (signingSecret.trim().length === 0) {
      res.status(500).json({
        error: {
          code: 'SIGNING_SECRET_UNAVAILABLE',
          message: 'HMAC signing secret is not configured',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f62-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      hrisProvider: d.hris_provider,
      protocolMode: d.protocol_mode,
      syncedMemberCount: d.synced_member_count,
      onboardingMinutes: d.onboarding_minutes,
      piiMinimized: d.pii_minimized,
      connectorRetryCount: d.connector_retry_count,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.hris_sso_auto_provisioning.v1',
      '/api/v2/prod/hris-sso-provisioning',
      tenantId,
      {
        id: item.id,
        hris_provider: item.hris_provider,
        protocol_mode: item.protocol_mode,
        status: item.status,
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
    const parsed = F62UpdateProvisioningSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid HRIS & SSO provisioning update payload',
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
      syncedMemberCount: parsed.data.synced_member_count,
      onboardingMinutes: parsed.data.onboarding_minutes,
      connectorRetryCount: parsed.data.connector_retry_count,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'HRIS & SSO provisioning record not found',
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
          message: 'HRIS & SSO provisioning record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
