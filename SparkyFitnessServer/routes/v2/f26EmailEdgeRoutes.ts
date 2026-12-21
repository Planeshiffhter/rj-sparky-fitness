import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F26EmailEdgeRepository,
  F26InvalidDkimSignatureError,
  F26_ENQUEUE_SLA_MS,
} from '../../comms/email/f26EmailEdgeRepository.js';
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

export const F26CreateDeliverySchema = z.object({
  direction: z.enum(['outbound', 'inbound']).default('outbound'),
  recipient_address: z.string().trim().email().max(255),
  mta_sts_policy: z.enum(['enforce', 'testing', 'none']).default('enforce'),
  enqueue_latency_ms: z.number().int().min(0).default(45),
  dkim_signature_hmac: z.string().length(64).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F26UpdateDeliverySchema = z.object({
  expected_version: z.number().int().min(1),
  status: z.enum(['enqueued', 'delivered', 'bounced', 'sla_breach']).optional(),
  mta_sts_policy: z.enum(['enforce', 'testing', 'none']).optional(),
});

export interface F26RouterDeps {
  repository?: F26EmailEdgeRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF26EmailEdgeRouter(deps: F26RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F26EmailEdgeRepository();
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
      feature: 'R14-F26',
      status: 'ok',
      degraded: false,
      schema: 'comms.email.v1',
      sla_target: `< ${F26_ENQUEUE_SLA_MS}ms DKIM/MTA-STS enqueue`,
    });
  });

  router.use(authGuard);

  router.get('/deliveries', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Email edge circuit open' },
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

  router.get('/deliveries/:id', async (req: Request, res: Response) => {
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
          message: 'Email delivery record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.enqueue_latency_ms < F26_ENQUEUE_SLA_MS,
    });
  });

  router.post('/deliveries', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Email edge circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F26CreateDeliverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid email delivery payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f26-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        direction: d.direction,
        recipientAddress: d.recipient_address,
        mtaStsPolicy: d.mta_sts_policy,
        enqueueLatencyMs: d.enqueue_latency_ms,
        incomingDkimHmac: d.dkim_signature_hmac,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.r25_branded_email_edge_inbound_reply_pipe.v1',
        '/api/v2/prod/email-edge',
        tenantId,
        {
          id: item.id,
          direction: item.direction,
          mta_sts_policy: item.mta_sts_policy,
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
      if (err instanceof F26InvalidDkimSignatureError) {
        res.status(400).json({
          error: { code: 'INVALID_DKIM_HMAC', message: err.message },
        });
        return;
      }
      throw err;
    }
  });

  router.patch('/deliveries/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F26UpdateDeliverySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid email delivery update payload',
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
      mtaStsPolicy: parsed.data.mta_sts_policy,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Email delivery record not found',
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

  router.delete('/deliveries/:id', async (req: Request, res: Response) => {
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
          message: 'Email delivery record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/deliveries/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Email delivery record not found',
        },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'email.enqueued',
        data: {
          id: item.id,
          direction: item.direction,
          mta_sts_policy: item.mta_sts_policy,
        },
      },
      {
        event: 'email.done',
        data: { id: item.id, status: item.status },
      },
    ]);
  });

  return router;
}

export default createF26EmailEdgeRouter();
