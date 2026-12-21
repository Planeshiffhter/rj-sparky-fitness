import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F06HabitStreakRepository,
  computeRrfCoachingScore,
} from '../../core/habit/f06HabitStreakRepository.js';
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

export const F06CreateHabitStreakSchema = z.object({
  habit_name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(64).default('fitness'),
  current_streak: z.number().int().min(0).default(0),
  longest_streak: z.number().int().min(0).default(0),
  coaching_prompt: z
    .string()
    .max(1000)
    .default('Stay consistent with your daily cadence.'),
  adherence_rank: z.number().int().min(1).default(1),
  recency_rank: z.number().int().min(1).default(1),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F06UpdateHabitStreakSchema = z.object({
  expected_version: z.number().int().min(1),
  habit_name: z.string().trim().min(1).max(200).optional(),
  current_streak: z.number().int().min(0).optional(),
  longest_streak: z.number().int().min(0).optional(),
  coaching_prompt: z.string().max(1000).optional(),
  status: z.enum(['active', 'paused', 'completed']).optional(),
});

export interface F06RouterDeps {
  repository?: F06HabitStreakRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF06HabitStreakRouter(deps: F06RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F06HabitStreakRepository();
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
      feature: 'R14-F06',
      status: 'ok',
      degraded: false,
      schema: 'internal.core.v1',
    });
  });

  router.use(authGuard);

  router.get('/streaks', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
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

  router.get('/streaks/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '');
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Habit streak not found' },
      });
      return;
    }
    res.status(200).json({ item });
  });

  router.post('/streaks', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F06CreateHabitStreakSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid habit streak payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f06-${randomUUID()}`;
    const d = parsed.data;
    const longest = Math.max(d.current_streak, d.longest_streak);
    const rrfScore = computeRrfCoachingScore(
      d.current_streak,
      longest,
      d.adherence_rank,
      d.recency_rank
    );

    const { item, idempotentReplay } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      habitName: d.habit_name,
      category: d.category,
      currentStreak: d.current_streak,
      longestStreak: longest,
      coachingPrompt: d.coaching_prompt,
      rrfScore,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.habit_streaks_adaptive_coaching.v1',
      '/api/v2/habit-streaks',
      tenantId,
      { id: item.id, habit_name: item.habit_name, rrf_score: item.rrf_score }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/streaks/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F06UpdateHabitStreakSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid habit streak update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const id = String(req.params.id ?? '');
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      habitName: parsed.data.habit_name,
      currentStreak: parsed.data.current_streak,
      longestStreak: parsed.data.longest_streak,
      coachingPrompt: parsed.data.coaching_prompt,
      status: parsed.data.status,
    });

    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Habit streak not found' },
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

  router.delete('/streaks/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '');
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Habit streak not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/streaks/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '');
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Habit streak not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'habit.progress',
        data: { id: item.id, current_streak: item.current_streak },
      },
      { event: 'habit.done', data: { id: item.id, rrf_score: item.rrf_score } },
    ]);
  });

  return router;
}

export default createF06HabitStreakRouter();
