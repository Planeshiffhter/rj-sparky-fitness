import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F50AntiCheatRejectedError,
  F50KAnonymityViolationError,
  F50_PARTICIPATION_RATE_SLA_PCT,
  PgCorporateChallengeRepository,
} from '../../corporate/challenges/f50CorporateChallengeRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F50CreateChallengeSchema = z.object({
  challenge_name: z.string().trim().min(1).max(255),
  participant_count: z.number().int().min(0),
  participation_rate_pct: z.number().min(0).max(100),
  max_daily_steps_per_user: z.number().int().min(0),
  anti_cheat_verified: z.boolean(),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F50UpdateChallengeSchema = z.object({
  expected_version: z.number().int().min(1),
  challenge_name: z.string().trim().min(1).max(255).optional(),
  participant_count: z.number().int().min(0).optional(),
  participation_rate_pct: z.number().min(0).max(100).optional(),
  max_daily_steps_per_user: z.number().int().min(0).optional(),
  anti_cheat_verified: z.boolean().optional(),
  status: z.enum(['active', 'sla_breach', 'completed']).optional(),
});

export interface F50RouterDeps {
  repository?: PgCorporateChallengeRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF50CorporateChallengeRouter(
  deps: F50RouterDeps = {}
): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new PgCorporateChallengeRepository(
      undefined,
      deps.authOptions?.signingSecret
    );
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
      feature: 'R14-F50',
      status: 'ok',
      degraded: false,
      schema: 'corporate.challenges.v1',
      sla_target: '> 58% participation rate',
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
          message: 'Corporate challenge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 50);
    writeSseEvents(res, [
      {
        event: 'corporate_challenges.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          challenge_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'corporate_challenges.done',
        data: { tenant_id: tenantId, status: 'ok' },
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
          message: 'Corporate challenge circuit open',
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
          message: 'Corporate challenge record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.participation_rate_pct) > F50_PARTICIPATION_RATE_SLA_PCT,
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
          message: 'Corporate challenge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F50CreateChallengeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid corporate challenge payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f50-${randomUUID()}`;
    const d = parsed.data;
    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        challengeName: d.challenge_name,
        participantCount: d.participant_count,
        participationRatePct: d.participation_rate_pct,
        maxDailyStepsPerUser: d.max_daily_steps_per_user,
        antiCheatVerified: d.anti_cheat_verified,
        payloadJson: d.payload_json,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.corporate_wellness_challenge_engine.v1',
        '/api/v2/prod/corporate-challenges',
        tenantId,
        {
          id: item.id,
          challenge_name: item.challenge_name,
          participant_count: item.participant_count,
          participation_rate_pct: item.participation_rate_pct,
          max_daily_steps_per_user: item.max_daily_steps_per_user,
          anti_cheat_verified: item.anti_cheat_verified,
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
      if (err instanceof F50KAnonymityViolationError) {
        res.status(400).json({
          error: {
            code: 'K_ANONYMITY_VIOLATION',
            message: err.message,
            participant_count: err.participantCount,
          },
        });
        return;
      }
      if (err instanceof F50AntiCheatRejectedError) {
        res.status(400).json({
          error: {
            code: 'ANTI_CHEAT_REJECTED',
            message: err.message,
            reason: err.reason,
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
    const parsed = F50UpdateChallengeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid corporate challenge update payload',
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
        challengeName: parsed.data.challenge_name,
        participantCount: parsed.data.participant_count,
        participationRatePct: parsed.data.participation_rate_pct,
        maxDailyStepsPerUser: parsed.data.max_daily_steps_per_user,
        antiCheatVerified: parsed.data.anti_cheat_verified,
        status: parsed.data.status,
      });
      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'Corporate challenge record not found',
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
      const event = buildCloudEvent(
        'com.vitatalent.r14.corporate_wellness_challenge_engine.updated.v1',
        '/api/v2/prod/corporate-challenges',
        tenantId,
        {
          id: updated.id,
          version: updated.version,
          status: updated.status,
        }
      );
      res.status(200).json({ item: updated, event });
    } catch (err) {
      if (err instanceof F50KAnonymityViolationError) {
        res.status(400).json({
          error: {
            code: 'K_ANONYMITY_VIOLATION',
            message: err.message,
            participant_count: err.participantCount,
          },
        });
        return;
      }
      if (err instanceof F50AntiCheatRejectedError) {
        res.status(400).json({
          error: {
            code: 'ANTI_CHEAT_REJECTED',
            message: err.message,
            reason: err.reason,
          },
        });
        return;
      }
      throw err;
    }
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
          message: 'Corporate challenge record not found',
        },
      });
      return;
    }
    const event = buildCloudEvent(
      'com.vitatalent.r14.corporate_wellness_challenge_engine.deleted.v1',
      '/api/v2/prod/corporate-challenges',
      tenantId,
      { id, deleted: true }
    );
    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}

export default createF50CorporateChallengeRouter();
