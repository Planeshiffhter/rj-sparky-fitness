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
  F70InjurySubstitutionRepository,
  F70_PLAN_CONTINUITY_SLA_PCT,
  F70_SEVERE_PAIN_THRESHOLD,
} from '../../training/injury/f70InjurySubstitutionRepository.js';

export const F70CreateSubstitutionSchema = z.object({
  affected_joint: z.string().min(1).max(128),
  pain_severity_score: z.number().int().min(1).max(10),
  original_exercise: z.string().min(1).max(255),
  substituted_exercise: z.string().min(1).max(255),
  plan_continuity_pct: z.number().min(0).max(100).default(90),
  non_diagnostic_acknowledged: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F70UpdateSubstitutionSchema = z.object({
  expected_version: z.number().int().min(1),
  substituted_exercise: z.string().min(1).max(255).optional(),
  plan_continuity_pct: z.number().min(0).max(100).optional(),
  pain_severity_score: z.number().int().min(1).max(10).optional(),
  status: z.enum(['substituted', 'refer_doctor', 'sla_breach']).optional(),
});

export interface F70RouterDeps {
  repository?: F70InjurySubstitutionRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF70InjurySubstitutionRouter(
  deps: F70RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F70InjurySubstitutionRepository();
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
      feature: 'R14-F70',
      status: 'ok',
      degraded: false,
      schema: 'training.injury_workout_substitution.v1',
      sla_target: `>= ${F70_PLAN_CONTINUITY_SLA_PCT}% plan continuity`,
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
        event: 'injury_substitution_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          severe_pain_threshold: F70_SEVERE_PAIN_THRESHOLD,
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
          message: 'Injury workout substitution circuit open',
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
          message: 'Injury substitution record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.plan_continuity_pct) >= F70_PLAN_CONTINUITY_SLA_PCT,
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
          message: 'Injury workout substitution circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F70CreateSubstitutionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid injury substitution payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.non_diagnostic_acknowledged !== true) {
      res.status(400).json({
        error: {
          code: 'NON_DIAGNOSTIC_GUARD_REQUIRED',
          message:
            'Non-diagnostic guidance acknowledgement is required before substituting exercises',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f70-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      affectedJoint: d.affected_joint,
      painSeverityScore: d.pain_severity_score,
      originalExercise: d.original_exercise,
      substitutedExercise: d.substituted_exercise,
      planContinuityPct: d.plan_continuity_pct,
      nonDiagnosticAcknowledged: d.non_diagnostic_acknowledged,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.injury_workout_substitution.v1',
      '/api/v2/prod/injury-substitutions',
      tenantId,
      {
        id: item.id,
        affected_joint: item.affected_joint,
        pain_severity_score: item.pain_severity_score,
        doctor_referral_triggered: item.doctor_referral_triggered,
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
    const parsed = F70UpdateSubstitutionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid injury substitution update payload',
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
      substitutedExercise: parsed.data.substituted_exercise,
      planContinuityPct: parsed.data.plan_continuity_pct,
      painSeverityScore: parsed.data.pain_severity_score,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Injury substitution record not found',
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
          message: 'Injury substitution record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
