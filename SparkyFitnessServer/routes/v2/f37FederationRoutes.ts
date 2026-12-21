import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F37CapabilityDeniedError,
  F37FederationRepository,
  F37_NEGOTIATION_SLA_MS,
} from '../../enterprise/federation/f37FederationRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F37CreateLinkSchema = z.object({
  partner_org_slug: z.string().trim().min(1).max(128),
  capabilities: z.array(z.string().trim().min(1)).default([]),
  negotiation_ms: z.number().int().min(0).default(25),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F37UpdateLinkSchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(['linked', 'sla_breach', 'suspended']).optional(),
  capabilities: z.array(z.string().trim().min(1)).optional(),
  negotiation_ms: z.number().int().min(0).optional(),
});

export interface F37RouterDeps {
  repository?: F37FederationRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF37FederationRouter(deps: F37RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F37FederationRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F37',
      status: 'ok',
      degraded: false,
      schema: 'enterprise.federation.v1',
      sla_target: '< 50ms capability negotiation',
    });
  });

  router.use(authGuard);

  router.get('/links', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Federation circuit open' },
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

  router.get('/links/:id', async (req: Request, res: Response) => {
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
          message: 'Federation link record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.negotiation_ms < F37_NEGOTIATION_SLA_MS,
    });
  });

  router.post('/links', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Federation circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F37CreateLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid federation link payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f37-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        partnerOrgSlug: d.partner_org_slug,
        capabilities: d.capabilities,
        negotiationMs: d.negotiation_ms,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.cross_org_federated_sharing_data_marketplace.v1',
        '/api/v2/prod/federation',
        tenantId,
        {
          id: item.id,
          partner_org_slug: item.partner_org_slug,
          capabilities_json: item.capabilities_json,
          sla_met: slaMet,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        sla_met: slaMet,
        idempotent_replay: idempotentReplay,
        event,
      });
    } catch (err) {
      if (err instanceof F37CapabilityDeniedError) {
        res.status(400).json({
          error: {
            code: 'CAPABILITY_DENIED',
            message: err.message,
            denied_capabilities: err.deniedCapabilities,
          },
        });
        return;
      }
      throw err;
    }
  });

  router.patch('/links/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F37UpdateLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid federation link update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    try {
      const updated = await repo.updateWithOptimisticLock({
        tenantId,
        id,
        expectedVersion: parsed.data.expected_version,
        status: parsed.data.status,
        capabilities: parsed.data.capabilities,
        negotiationMs: parsed.data.negotiation_ms,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Federation link record not found',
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
    } catch (err) {
      if (err instanceof F37CapabilityDeniedError) {
        res.status(400).json({
          error: {
            code: 'CAPABILITY_DENIED',
            message: err.message,
            denied_capabilities: err.deniedCapabilities,
          },
        });
        return;
      }
      throw err;
    }
  });

  router.delete('/links/:id', async (req: Request, res: Response) => {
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
          message: 'Federation link record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Federation circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'federation.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          link_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'federation.done',
        data: { tenant_id: tenantId, status: 'ok' },
      },
    ]);
  });

  return router;
}

export default createF37FederationRouter();
