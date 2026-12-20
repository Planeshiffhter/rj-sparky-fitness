import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F49ClientConsentRequiredError,
  F49_ACTIVE_CLIENT_SLA_MIN,
  PgTrainerCoachRepository,
} from '../../coaching/portal/f49TrainerCoachRepository.js';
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

export const F49CreateRosterSchema = z.object({
  roster_name: z.string().trim().min(1).max(255),
  active_client_count: z.number().int().min(0).default(0),
  client_consent_granted: z.boolean(),
  raw_invite_token: z.string().trim().min(1).max(4096),
  weekly_checkin_cadence: z
    .enum(['daily', 'weekly', 'biweekly'])
    .default('weekly'),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F49UpdateRosterSchema = z.object({
  expected_version: z.number().int().min(1),
  roster_name: z.string().trim().min(1).max(255).optional(),
  active_client_count: z.number().int().min(0).optional(),
  weekly_checkin_cadence: z.enum(['daily', 'weekly', 'biweekly']).optional(),
  status: z.enum(['active', 'sla_breach', 'paused']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface F49RouterDeps {
  repository?: PgTrainerCoachRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF49TrainerCoachRouter(deps: F49RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new PgTrainerCoachRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F49',
      status: 'ok',
      degraded: false,
      schema: 'coaching.portal.v1',
      sla_target: '>= 25 active clients per roster',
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Trainer coach portal circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    try {
      const items = await repo.listByTenant(tenantId, 50);
      resilience.setTenantDegraded(tenantId, false);
      writeSseEvents(res, [
        {
          event: 'trainer_coach.snapshot',
          data: {
            tenant_id: tenantId,
            count: items.length,
            roster_ids: items.map((item) => item.id),
          },
        },
        {
          event: 'trainer_coach.done',
          data: { tenant_id: tenantId, status: 'ok' },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      writeSseEvents(res, [
        {
          event: 'trainer_coach.degraded',
          data: {
            tenant_id: tenantId,
            count: 0,
            degraded_fallback_used: true,
          },
        },
        {
          event: 'trainer_coach.done',
          data: { tenant_id: tenantId, status: 'degraded' },
        },
      ]);
    }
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
          message: 'Trainer coach portal circuit open',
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
          message: 'Trainer coach portal circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F49CreateRosterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid trainer coach roster payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.client_consent_granted !== true) {
      res.status(400).json({
        error: {
          code: 'CLIENT_CONSENT_REQUIRED',
          message:
            'R22 client consent must be granted before creating a trainer roster',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f49-${randomUUID()}`;

    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        rosterName: d.roster_name,
        activeClientCount: d.active_client_count,
        clientConsentGranted: d.client_consent_granted,
        rawInviteToken: d.raw_invite_token,
        weeklyCheckinCadence: d.weekly_checkin_cadence,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.multi_tenant_trainer_coach_portal.v1',
        '/api/v2/prod/trainer-coach-portal',
        tenantId,
        {
          id: item.id,
          roster_name: item.roster_name,
          active_client_count: item.active_client_count,
          weekly_checkin_cadence: item.weekly_checkin_cadence,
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
    } catch (err) {
      if (err instanceof F49ClientConsentRequiredError) {
        res.status(400).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      throw err;
    }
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Trainer coach portal circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F49UpdateRosterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid trainer coach roster update payload',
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
      rosterName: parsed.data.roster_name,
      activeClientCount: parsed.data.active_client_count,
      weeklyCheckinCadence: parsed.data.weekly_checkin_cadence,
      status: parsed.data.status,
      payloadJson: parsed.data.metadata,
    });

    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Trainer coach roster record not found',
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

    const slaMet = updated.active_client_count >= F49_ACTIVE_CLIENT_SLA_MIN;
    const event = buildCloudEvent(
      'com.vitatalent.r14.multi_tenant_trainer_coach_portal.updated.v1',
      '/api/v2/prod/trainer-coach-portal',
      tenantId,
      {
        id: updated.id,
        roster_name: updated.roster_name,
        active_client_count: updated.active_client_count,
        version: updated.version,
        status: updated.status,
        sla_met: slaMet,
      }
    );

    res.status(200).json({ item: updated, sla_met: slaMet, event });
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Trainer coach portal circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Trainer coach roster record not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.multi_tenant_trainer_coach_portal.deleted.v1',
      '/api/v2/prod/trainer-coach-portal',
      tenantId,
      {
        id,
        status: 'deleted',
      }
    );

    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}

export default createF49TrainerCoachRouter();
