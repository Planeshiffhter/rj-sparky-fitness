import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F59CbtHabitRepository,
  F59JournalE2eeRequiredError,
  F59ToneGuardrailBlockedError,
  F59_BINGE_REDUCTION_SLA_PCT,
  isAllowedF59ToneVariant,
} from '../../coaching/cbt/f59CbtHabitRepository.js';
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

export const F59CreateHabitLoopSchema = z.object({
  habit_cue_label: z.string().trim().min(1).max(255),
  tone_variant: z.string().trim().min(1).max(64),
  journal_e2ee_encrypted: z.boolean(),
  plaintext_journal: z.string().optional(),
  weekend_binge_reduction_pct: z.number().min(0).max(100),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F59UpdateHabitLoopSchema = z.object({
  expected_version: z.number().int().min(1),
  habit_cue_label: z.string().trim().min(1).max(255).optional(),
  tone_variant: z.string().trim().min(1).max(64).optional(),
  weekend_binge_reduction_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['active', 'sla_breach', 'paused']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface F59RouterDeps {
  repository?: F59CbtHabitRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF59CbtHabitRouter(deps: F59RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F59CbtHabitRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F59',
      status: 'ok',
      degraded: false,
      schema: 'coaching.cbt_habit_loop.v1',
      sla_target: '>=30% weekend binge reduction with E2EE journal guard',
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
          message: 'CBT habit-loop micro-coach circuit open',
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
          event: 'cbt_habit_loop.snapshot',
          data: {
            tenant_id: tenantId,
            count: items.length,
            habit_loop_ids: items.map((item) => item.id),
          },
        },
        {
          event: 'cbt_habit_loop.done',
          data: { tenant_id: tenantId, status: 'ok' },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      writeSseEvents(res, [
        {
          event: 'cbt_habit_loop.degraded',
          data: {
            tenant_id: tenantId,
            count: 0,
            degraded_fallback_used: true,
          },
        },
        {
          event: 'cbt_habit_loop.done',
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
          message: 'CBT habit-loop micro-coach circuit open',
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'CBT habit-loop micro-coach circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'CBT habit-loop record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met:
        Number(item.weekend_binge_reduction_pct) >= F59_BINGE_REDUCTION_SLA_PCT,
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
          message: 'CBT habit-loop micro-coach circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F59CreateHabitLoopSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CBT habit-loop payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    const hasPlaintextJournal =
      typeof d.plaintext_journal === 'string' &&
      d.plaintext_journal.trim().length > 0;
    if (d.journal_e2ee_encrypted !== true || hasPlaintextJournal) {
      res.status(400).json({
        error: {
          code: 'JOURNAL_E2EE_REQUIRED',
          message:
            'Private CBT journal entries must be end-to-end encrypted; plaintext journal content is forbidden',
        },
      });
      return;
    }
    if (
      d.tone_variant === 'preachy' ||
      !isAllowedF59ToneVariant(d.tone_variant)
    ) {
      res.status(400).json({
        error: {
          code: 'TONE_GUARDRAIL_BLOCKED',
          message:
            'Blocked tone_variant; must be one of empathetic_coach, neutral_scientist, celebratory_peer',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f59-${randomUUID()}`;

    try {
      const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
        tenantId,
        idempotencyKey,
        habitCueLabel: d.habit_cue_label,
        toneVariant: d.tone_variant,
        journalE2eeEncrypted: d.journal_e2ee_encrypted,
        plaintextJournal: d.plaintext_journal,
        weekendBingeReductionPct: d.weekend_binge_reduction_pct,
        payloadJson: d.metadata,
        signingSecret: deps.authOptions?.signingSecret,
      });

      const event = buildCloudEvent(
        'com.vitatalent.r14.cbt_habit_loop.v1',
        '/api/v2/prod/cbt-habit-loops',
        tenantId,
        {
          id: item.id,
          habit_cue_label: item.habit_cue_label,
          tone_variant: item.tone_variant,
          weekend_binge_reduction_pct: item.weekend_binge_reduction_pct,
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
      if (
        err instanceof F59JournalE2eeRequiredError ||
        err instanceof F59ToneGuardrailBlockedError
      ) {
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
          message: 'CBT habit-loop micro-coach circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F59UpdateHabitLoopSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CBT habit-loop update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    if (
      parsed.data.tone_variant !== undefined &&
      (parsed.data.tone_variant === 'preachy' ||
        !isAllowedF59ToneVariant(parsed.data.tone_variant))
    ) {
      res.status(400).json({
        error: {
          code: 'TONE_GUARDRAIL_BLOCKED',
          message:
            'Blocked tone_variant; must be one of empathetic_coach, neutral_scientist, celebratory_peer',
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
        habitCueLabel: parsed.data.habit_cue_label,
        toneVariant: parsed.data.tone_variant,
        weekendBingeReductionPct: parsed.data.weekend_binge_reduction_pct,
        status: parsed.data.status,
        payloadJson: parsed.data.metadata,
      });

      if (!updated) {
        const exists = await repo.getById(tenantId, id);
        if (!exists) {
          res.status(404).json({
            error: {
              code: 'NOT_FOUND',
              message: 'CBT habit-loop record not found',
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

      const slaMet =
        Number(updated.weekend_binge_reduction_pct) >=
        F59_BINGE_REDUCTION_SLA_PCT;
      const event = buildCloudEvent(
        'com.vitatalent.r14.cbt_habit_loop.updated.v1',
        '/api/v2/prod/cbt-habit-loops',
        tenantId,
        {
          id: updated.id,
          habit_cue_label: updated.habit_cue_label,
          tone_variant: updated.tone_variant,
          version: updated.version,
          status: updated.status,
          sla_met: slaMet,
        }
      );

      res.status(200).json({ item: updated, sla_met: slaMet, event });
    } catch (err) {
      if (err instanceof F59ToneGuardrailBlockedError) {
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
          message: 'CBT habit-loop micro-coach circuit open',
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
          message: 'CBT habit-loop record not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.cbt_habit_loop.deleted.v1',
      '/api/v2/prod/cbt-habit-loops',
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

export default createF59CbtHabitRouter();
