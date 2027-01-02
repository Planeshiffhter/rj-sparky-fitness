import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
import { randomUUID } from 'node:crypto';
import { createOnce } from '../../core/prod/createOnce.js';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  computeSha256Hex,
  isAcyclicDag,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import { F02WorkoutPlannerRepository } from '../../core/progressive/f02WorkoutPlannerRepository.js';

export interface F02WorkoutPlannerRouterDeps {
  repository?: F02WorkoutPlannerRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

const exerciseInputSchema = z.object({
  exercise_key: z.string().trim().min(1).max(120),
  exercise_name: z.string().trim().min(1).max(160),
  target_sets: z.number().int().min(1).max(20),
  target_reps: z.number().int().min(1).max(100),
  base_weight_kg: z.number().min(0).max(1000),
  progression_step_kg: z.number().min(0).max(100).optional(),
  sort_order: z.number().int().min(0).max(1000).optional(),
});

const dependencySchema = z.object({
  from: z.string().trim().min(1).max(120),
  to: z.string().trim().min(1).max(120),
});

const createPlanSchema = z.object({
  plan_name: z.string().trim().min(1).max(160),
  progression_pct: z.number().min(0.5).max(50),
  exercises: z.array(exerciseInputSchema).min(1).max(50),
  dependencies: z.array(dependencySchema).max(200).optional().default([]),
});

const updatePlanSchema = z.object({
  expected_version: z.number().int().min(1),
  plan_name: z.string().trim().min(1).max(160).optional(),
  progression_pct: z.number().min(0.5).max(50).optional(),
  status: z.enum(['active', 'paused', 'completed']).optional(),
  exercises: z.array(exerciseInputSchema).min(1).max(50).optional(),
  dependencies: z.array(dependencySchema).max(200).optional(),
});

const CLOUD_EVENT_SOURCE = '/api/v2/workout-planner';

function measureLatencyMs(startNs: bigint): number {
  const diffNs = process.hrtime.bigint() - startNs;
  return Number((Number(diffNs) / 1_000_000).toFixed(3));
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.setHeader('Cache-Control', 'no-store');
  const errorBody: Record<string, unknown> = { code, message };
  if (details !== undefined) {
    errorBody.details = details;
  }
  res.status(status).json({ error: errorBody });
}

function extractPlanId(req: AuthenticatedProdRequest): string {
  const raw = req.params.id;
  if (Array.isArray(raw)) {
    return raw[0]?.trim() ?? '';
  }
  return typeof raw === 'string' ? raw.trim() : '';
}

export function createF02WorkoutPlannerRouter(
  deps?: F02WorkoutPlannerRouterDeps
): Router {
  const router = Router();
  const repository = deps?.repository ?? new F02WorkoutPlannerRepository();
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps?.authDbExecutor,
    signingSecret: deps?.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

  router.get('/healthz', readGuard, (req: AuthenticatedProdRequest, res) => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const circuitOpen = resilience.isCircuitOpen(principal.tenantId);
    const degraded = resilience.isTenantDegraded(principal.tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: circuitOpen || degraded ? 'degraded' : 'ok',
      feature: 'r14-f02-workout-planner',
      tenant_id: principal.tenantId,
      circuit_open: circuitOpen,
      degraded,
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
        return;
      }
      if (!resilience.consumeRateToken(principal.tenantId)) {
        sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
        return;
      }
      try {
        const plans = await repository.listPlans(principal.tenantId);
        const snapshotEvent = buildCloudEvent(
          'com.sparkyfitness.r14.f02.plan.snapshot',
          CLOUD_EVENT_SOURCE,
          principal.tenantId,
          {
            tenant_id: principal.tenantId,
            active_plan_count: plans.length,
            plan_ids: plans.map((p) => p.id),
            plans: plans.map(({ id, version, status, audit_checksum }) => ({
              id,
              version,
              status,
              audit_checksum,
            })),
          }
        );
        streamSnapshot(
          req,
          res,
          'f02',
          [
            plans.map((p) => [p.id, p.version, p.status]),
            resilience.isTenantDegraded(principal.tenantId),
            resilience.isCircuitOpen(principal.tenantId),
          ],
          [
            { event: 'plan.snapshot', data: snapshotEvent },
            {
              event: 'health',
              data: {
                tenant_id: principal.tenantId,
                degraded: resilience.isTenantDegraded(principal.tenantId),
                circuit_open: resilience.isCircuitOpen(principal.tenantId),
              },
            },
          ]
        );
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(res, 500, 'STREAM_ERROR', 'Failed to stream workout plans.');
      }
    }
  );

  const handleCreatePlan = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startNs = process.hrtime.bigint();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }

    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }

    if (resilience.isCircuitOpen(principal.tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Workout planner temporarily degraded for tenant.'
      );
      return;
    }

    const parsed = createPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid workout plan payload.',
        parsed.error.issues
      );
      return;
    }

    const data = parsed.data;
    const exerciseKeys = data.exercises.map((ex) => ex.exercise_key);
    if (
      new Set(exerciseKeys).size !== exerciseKeys.length ||
      data.dependencies.some(
        (edge) =>
          !exerciseKeys.includes(edge.from) || !exerciseKeys.includes(edge.to)
      ) ||
      !isAcyclicDag(exerciseKeys, data.dependencies)
    ) {
      sendError(
        res,
        400,
        'CYCLE_DETECTED',
        'Exercise dependency graph contains a cycle.'
      );
      return;
    }

    const rawIdemKey = req.header('idempotency-key');
    const idempotencyKey =
      rawIdemKey && rawIdemKey.trim().length > 0
        ? rawIdemKey.trim()
        : randomUUID();

    try {
      const auditChecksum = computeSha256Hex({
        tenant_id: principal.tenantId,
        actor_id: principal.actorId,
        plan_name: data.plan_name,
        progression_pct: data.progression_pct,
        exercises: data.exercises,
        dependencies: data.dependencies,
      });

      if (idempotencyKey.length > 255) {
        res.status(400).json({
          error: {
            code: 'INVALID_IDEMPOTENCY_KEY',
            message: 'Key exceeds 255 characters.',
          },
        });
        return;
      }
      const { record: created, replayed } = await createOnce(
        'r14_f02_workout_plans_tenant_idem_uq',
        () =>
          repository.createPlan({
            tenantId: principal.tenantId,
            actorId: principal.actorId,
            planName: data.plan_name,
            progressionPct: data.progression_pct,
            exercises: data.exercises,
            dependencies: data.dependencies,
            idempotencyKey,
            auditChecksum,
          }),
        () =>
          repository.findByIdempotencyKey(
            principal.tenantId,
            idempotencyKey,
            auditChecksum
          )
      );
      if (!created) {
        res.status(409).json({
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Key belongs to a different or deleted record.',
          },
        });
        return;
      }

      const cloudEvent = buildCloudEvent(
        'com.sparkyfitness.r14.f02.plan.created',
        CLOUD_EVENT_SOURCE,
        created.id,
        {
          plan_id: created.id,
          tenant_id: created.tenant_id,
          plan_name: created.plan_name,
          progression_pct: created.progression_pct,
          version: created.version,
          audit_checksum: created.audit_checksum,
        }
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(replayed ? 200 : 201).json({
        plan: created,
        idempotent_replay: replayed,
        audit_checksum: created.audit_checksum,
        cloud_event: cloudEvent,
        latency_ms: measureLatencyMs(startNs),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to create workout plan.');
    }
  };

  const handleListPlans = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startNs = process.hrtime.bigint();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    try {
      const plans = await repository.listPlans(principal.tenantId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        plans,
        count: plans.length,
        latency_ms: measureLatencyMs(startNs),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to list workout plans.');
    }
  };

  const handleGetPlan = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startNs = process.hrtime.bigint();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    const planId = extractPlanId(req);
    if (!planId) {
      sendError(res, 400, 'INVALID_ID', 'Plan ID is required.');
      return;
    }
    try {
      const plan = await repository.getPlanById(principal.tenantId, planId);
      if (!plan) {
        sendError(res, 404, 'NOT_FOUND', 'Workout plan not found.');
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        plan,
        latency_ms: measureLatencyMs(startNs),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to fetch workout plan.');
    }
  };

  const handleUpdatePlan = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startNs = process.hrtime.bigint();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    const planId = extractPlanId(req);
    if (!planId) {
      sendError(res, 400, 'INVALID_ID', 'Plan ID is required.');
      return;
    }
    const parsed = updatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid workout plan update payload.',
        parsed.error.issues
      );
      return;
    }
    const data = parsed.data;
    try {
      if (data.exercises || data.dependencies) {
        const current = await repository.getPlanById(
          principal.tenantId,
          planId
        );
        if (!current) {
          sendError(res, 404, 'NOT_FOUND', 'Workout plan not found.');
          return;
        }
        if (current.version !== data.expected_version) {
          sendError(res, 409, 'VERSION_CONFLICT', 'Plan version changed.');
          return;
        }
        const keys = (data.exercises ?? current.exercises).map(
          (ex) => ex.exercise_key
        );
        const edges = data.dependencies ?? current.dependencies;
        if (
          new Set(keys).size !== keys.length ||
          edges.some(
            (edge) => !keys.includes(edge.from) || !keys.includes(edge.to)
          ) ||
          !isAcyclicDag(keys, edges)
        ) {
          sendError(
            res,
            400,
            'CYCLE_DETECTED',
            'Dependencies must form an acyclic graph of distinct plan exercises.'
          );
          return;
        }
      }
      const auditChecksum = computeSha256Hex({
        tenant_id: principal.tenantId,
        actor_id: principal.actorId,
        plan_id: planId,
        expected_version: data.expected_version,
        plan_name: data.plan_name,
        progression_pct: data.progression_pct,
        status: data.status,
        exercises: data.exercises,
        dependencies: data.dependencies,
      });

      const result = await repository.updatePlan({
        planId,
        tenantId: principal.tenantId,
        expectedVersion: data.expected_version,
        planName: data.plan_name,
        progressionPct: data.progression_pct,
        status: data.status,
        exercises: data.exercises,
        dependencies: data.dependencies,
        auditChecksum,
      });

      if (result === 'CONFLICT') {
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Workout plan version conflict; refresh and retry.'
        );
        return;
      }
      if (result === 'NOT_FOUND') {
        sendError(res, 404, 'NOT_FOUND', 'Workout plan not found.');
        return;
      }

      const cloudEvent = buildCloudEvent(
        'com.sparkyfitness.r14.f02.plan.updated',
        CLOUD_EVENT_SOURCE,
        result.id,
        {
          plan_id: result.id,
          tenant_id: result.tenant_id,
          version: result.version,
          audit_checksum: result.audit_checksum,
        }
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        plan: result,
        audit_checksum: result.audit_checksum,
        cloud_event: cloudEvent,
        latency_ms: measureLatencyMs(startNs),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to update workout plan.');
    }
  };

  const handleDeletePlan = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startNs = process.hrtime.bigint();
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    if (!resilience.consumeRateToken(principal.tenantId)) {
      sendError(res, 429, 'RATE_LIMITED', 'Per-tenant rate limit exceeded.');
      return;
    }
    const planId = extractPlanId(req);
    if (!planId) {
      sendError(res, 400, 'INVALID_ID', 'Plan ID is required.');
      return;
    }
    try {
      const result = await repository.deletePlanCascade(
        principal.tenantId,
        planId
      );
      if (!result.deleted) {
        sendError(res, 404, 'NOT_FOUND', 'Workout plan not found.');
        return;
      }

      const cloudEvent = buildCloudEvent(
        'com.sparkyfitness.r14.f02.plan.deleted',
        CLOUD_EVENT_SOURCE,
        planId,
        {
          plan_id: planId,
          tenant_id: principal.tenantId,
          deleted_exercises_count: result.deletedExercisesCount,
        }
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        deleted: true,
        plan_id: planId,
        deleted_exercises_count: result.deletedExercisesCount,
        cloud_event: cloudEvent,
        latency_ms: measureLatencyMs(startNs),
      });
    } catch {
      resilience.recordFailure(principal.tenantId);
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to delete workout plan.');
    }
  };

  router.post('/', writeGuard, handleCreatePlan);
  router.post('/plans', writeGuard, handleCreatePlan);
  router.get(
    '/library',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        res.sendStatus(401);
        return;
      }
      const term = z.string().trim().min(2).max(120).safeParse(req.query.q);
      if (!term.success) {
        sendError(res, 400, 'INVALID_QUERY', 'Provide an exercise name.');
        return;
      }
      try {
        res.json({
          items: await repository.exerciseLibrary(
            principal.tenantId,
            term.data
          ),
        });
      } catch {
        sendError(
          res,
          503,
          'LIBRARY_UNAVAILABLE',
          'Exercise lookup unavailable.'
        );
      }
    }
  );
  router.get(
    '/plans/:id/progression',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        res.sendStatus(401);
        return;
      }
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) {
        sendError(res, 400, 'INVALID_ID', 'Invalid plan id.');
        return;
      }
      try {
        const items = await repository.progression(principal.tenantId, id.data);
        if (!items.length) {
          sendError(res, 404, 'NOT_FOUND', 'No active plan found.');
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ items, review: computeSha256Hex(items) });
      } catch {
        sendError(
          res,
          503,
          'PROGRESSION_UNAVAILABLE',
          'Unable to read completed sets.'
        );
      }
    }
  );
  router.post(
    '/plans/:id/progression',
    writeGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const principal = req.prodPrincipal;
      if (!principal) {
        res.sendStatus(401);
        return;
      }
      const id = z.uuid().safeParse(req.params.id);
      const body = z
        .object({
          expected_version: z.number().int().positive(),
          review: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .strict()
        .safeParse(req.body);
      if (!id.success || !body.success) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Plan and review are required.'
        );
        return;
      }
      try {
        const result = await repository.applyProgression(
          principal.tenantId,
          id.data,
          principal.actorId,
          body.data.expected_version,
          body.data.review
        );
        if (result === 'NOT_FOUND') {
          sendError(res, 404, 'NOT_FOUND', 'Active plan not found.');
          return;
        }
        if (result === 'STALE') {
          sendError(
            res,
            409,
            'STALE_PROGRESSION',
            'No applicable changes. Review the latest completed sets.'
          );
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ plan: result });
      } catch {
        resilience.recordFailure(principal.tenantId);
        sendError(
          res,
          503,
          'PROGRESSION_UNAVAILABLE',
          'Could not apply the reviewed changes.'
        );
      }
    }
  );
  router.get('/', readGuard, handleListPlans);
  router.get('/plans', readGuard, handleListPlans);
  router.get('/plans/:id', readGuard, handleGetPlan);
  router.get('/:id', readGuard, handleGetPlan);
  router.patch('/plans/:id', writeGuard, handleUpdatePlan);
  router.patch('/:id', writeGuard, handleUpdatePlan);
  router.delete('/plans/:id', writeGuard, handleDeletePlan);
  router.delete('/:id', writeGuard, handleDeletePlan);

  return router;
}

export default createF02WorkoutPlannerRouter();

// This feature can render independently on a partially installed workbench.
export const standaloneWorkbench = true;
