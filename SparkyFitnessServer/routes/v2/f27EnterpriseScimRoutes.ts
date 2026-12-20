import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F27EnterpriseScimRepository,
  PROPAGATION_SLA_MS,
} from '../../enterprise/sso/f27EnterpriseScimRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F27CreateScimSyncSchema = z.object({
  idp_protocol: z.enum(['saml', 'oidc']).default('oidc'),
  scim_group_external_id: z.string().trim().min(1).max(160),
  rebac_tuples: z.array(z.record(z.string(), z.unknown())).default([]),
  propagation_ms: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F27UpdateScimSyncSchema = z.object({
  expected_version: z.number().int().min(1),
  propagation_ms: z.number().int().min(0).optional(),
  status: z.enum(['synced', 'sla_breach', 'revoked']).optional(),
});

export interface F27RouterDeps {
  repository?: F27EnterpriseScimRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF27EnterpriseScimRouter(
  deps: F27RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F27EnterpriseScimRepository();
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
      feature: 'R14-F27',
      status: 'ok',
      degraded: false,
      schema: 'enterprise.sso.v1',
      sla_target: '< 50ms SCIM-to-ReBAC tuple propagation',
    });
  });

  router.use(authGuard);

  router.get('/syncs', async (req: Request, res: Response) => {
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
          message: 'Enterprise SCIM circuit open',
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

  router.get('/syncs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'SCIM sync record not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.propagation_ms < PROPAGATION_SLA_MS,
    });
  });

  router.post('/syncs', async (req: Request, res: Response) => {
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
          message: 'Enterprise SCIM circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F27CreateScimSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid enterprise SCIM sync payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f27-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      idpProtocol: d.idp_protocol,
      scimGroupExternalId: d.scim_group_external_id,
      rebacTuplesJson: d.rebac_tuples,
      propagationMs: d.propagation_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.enterprise_scim_sync.v1',
      '/api/v2/prod/enterprise-scim',
      tenantId,
      {
        id: item.id,
        idp_protocol: item.idp_protocol,
        scim_group_external_id: item.scim_group_external_id,
        propagation_ms: item.propagation_ms,
        prev_hash: item.prev_hash,
        entry_hash: item.entry_hash,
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

  router.patch('/syncs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F27UpdateScimSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid enterprise SCIM update payload',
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
      propagationMs: parsed.data.propagation_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'SCIM sync record not found' },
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

  router.delete('/syncs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'SCIM sync record not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/syncs/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'SCIM sync record not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'scim.sync',
        data: {
          id: item.id,
          idp_protocol: item.idp_protocol,
          scim_group_external_id: item.scim_group_external_id,
          prev_hash: item.prev_hash,
          entry_hash: item.entry_hash,
        },
      },
      {
        event: 'scim.done',
        data: {
          id: item.id,
          status: item.status,
          propagation_ms: item.propagation_ms,
          sla_met: item.propagation_ms < PROPAGATION_SLA_MS,
        },
      },
    ]);
  });

  return router;
}

export default createF27EnterpriseScimRouter();
