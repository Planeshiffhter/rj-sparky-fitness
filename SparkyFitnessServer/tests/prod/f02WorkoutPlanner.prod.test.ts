import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import { F02WorkoutPlannerRepository } from '../../core/progressive/f02WorkoutPlannerRepository.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import { createF02WorkoutPlannerRouter } from '../../routes/v2/f02WorkoutPlannerRoutes.js';

const TEST_SECRET = 'r14-f02-test-signing-secret-32chars!!';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const READONLY_API_KEY = 'sf_readonly_key_f02_test';
const WRITE_API_KEY = 'sf_write_key_f02_test';

interface StoredPlan {
  id: string;
  tenant_id: string;
  actor_id: string;
  plan_name: string;
  progression_pct: number;
  status: string;
  version: number;
  idempotency_key: string | null;
  audit_checksum: string;
  dependencies: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface StoredExercise {
  id: string;
  plan_id: string;
  tenant_id: string;
  exercise_key: string;
  exercise_name: string;
  target_sets: number;
  target_reps: number;
  base_weight_kg: number;
  progression_step_kg: number;
  sort_order: number;
  created_at: string;
}

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createStatefulMockPg(): {
  clientFactory: DbClientFactory;
  recordedQueries: RecordedQuery[];
  plans: StoredPlan[];
  exercises: StoredExercise[];
} {
  const plans: StoredPlan[] = [];
  const exercises: StoredExercise[] = [];
  const recordedQueries: RecordedQuery[] = [];

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedQueries.push({ sql: normalized, params: [...params] });

      if (
        normalized === 'BEGIN' ||
        normalized === 'COMMIT' ||
        normalized === 'ROLLBACK'
      ) {
        return { rows: [], rowCount: 0 };
      }

      if (normalized.startsWith('INSERT INTO public.r14_f02_workout_plans')) {
        const now = new Date().toISOString();
        const row: StoredPlan = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          actor_id: String(params[2]),
          plan_name: String(params[3]),
          progression_pct: Number(params[4]),
          status: 'active',
          version: 1,
          idempotency_key: params[5] ? String(params[5]) : null,
          audit_checksum: String(params[6]),
          dependencies: String(params[7]),
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        plans.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (normalized.startsWith('INSERT INTO public.r14_f02_plan_exercises')) {
        const now = new Date().toISOString();
        const row: StoredExercise = {
          id: String(params[0]),
          plan_id: String(params[1]),
          tenant_id: String(params[2]),
          exercise_key: String(params[3]),
          exercise_name: String(params[4]),
          target_sets: Number(params[5]),
          target_reps: Number(params[6]),
          base_weight_kg: Number(params[7]),
          progression_step_kg: Number(params[8]),
          sort_order: Number(params[9]),
          created_at: now,
        };
        exercises.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.includes('FROM public.r14_f02_workout_plans') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const idemKey = String(params[1]);
        const found = plans.find(
          (p) =>
            p.tenant_id === tenantId &&
            p.idempotency_key === idemKey &&
            p.deleted_at === null
        );
        return {
          rows: found ? [found as unknown as Record<string, unknown>] : [],
          rowCount: found ? 1 : 0,
        };
      }

      if (
        normalized.includes('FROM public.r14_f02_workout_plans') &&
        normalized.includes('WHERE id = $1 AND tenant_id = $2')
      ) {
        const planId = String(params[0]);
        const tenantId = String(params[1]);
        const found = plans.find(
          (p) =>
            p.id === planId && p.tenant_id === tenantId && p.deleted_at === null
        );
        return {
          rows: found ? [found as unknown as Record<string, unknown>] : [],
          rowCount: found ? 1 : 0,
        };
      }

      if (
        normalized.includes('FROM public.r14_f02_workout_plans') &&
        normalized.includes('WHERE tenant_id = $1 AND deleted_at IS NULL')
      ) {
        const tenantId = String(params[0]);
        const matched = plans.filter(
          (p) => p.tenant_id === tenantId && p.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.includes('FROM public.r14_f02_plan_exercises') &&
        normalized.includes('plan_id = ANY($2::uuid[])')
      ) {
        const tenantId = String(params[0]);
        const planIds = Array.isArray(params[1])
          ? params[1].map((id) => String(id))
          : [];
        const matched = exercises.filter(
          (e) => e.tenant_id === tenantId && planIds.includes(e.plan_id)
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM public.r14_f02_plan_exercises') &&
        normalized.includes('WHERE plan_id = $1 AND tenant_id = $2')
      ) {
        const planId = String(params[0]);
        const tenantId = String(params[1]);
        const matched = exercises.filter(
          (e) => e.plan_id === planId && e.tenant_id === tenantId
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f02_workout_plans') &&
        normalized.includes('version = $3')
      ) {
        const planId = String(params[0]);
        const tenantId = String(params[1]);
        const expectedVersion = Number(params[2]);
        const plan = plans.find(
          (p) =>
            p.id === planId &&
            p.tenant_id === tenantId &&
            p.version === expectedVersion &&
            p.deleted_at === null
        );
        if (!plan) {
          return { rows: [], rowCount: 0 };
        }
        if (params[3] !== null && params[3] !== undefined) {
          plan.plan_name = String(params[3]);
        }
        if (params[4] !== null && params[4] !== undefined) {
          plan.progression_pct = Number(params[4]);
        }
        if (params[5] !== null && params[5] !== undefined) {
          plan.status = String(params[5]);
        }
        if (params[6] !== null && params[6] !== undefined) {
          plan.dependencies = String(params[6]);
        }
        plan.audit_checksum = String(params[7]);
        plan.version += 1;
        plan.updated_at = new Date().toISOString();
        return {
          rows: [plan as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (normalized.startsWith('DELETE FROM public.r14_f02_plan_exercises')) {
        const planId = String(params[0]);
        const tenantId = String(params[1]);
        let removed = 0;
        for (let i = exercises.length - 1; i >= 0; i -= 1) {
          if (
            exercises[i].plan_id === planId &&
            exercises[i].tenant_id === tenantId
          ) {
            exercises.splice(i, 1);
            removed += 1;
          }
        }
        return { rows: [], rowCount: removed };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f02_workout_plans') &&
        normalized.includes("status = 'deleted'")
      ) {
        const planId = String(params[0]);
        const tenantId = String(params[1]);
        const plan = plans.find(
          (p) =>
            p.id === planId && p.tenant_id === tenantId && p.deleted_at === null
        );
        if (!plan) {
          return { rows: [], rowCount: 0 };
        }
        plan.deleted_at = new Date().toISOString();
        plan.status = 'deleted';
        plan.updated_at = plan.deleted_at;
        return { rows: [{ id: plan.id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release(): void {
      // no-op for mock client
    },
  };

  const clientFactory: DbClientFactory = async () => client;
  return { clientFactory, recordedQueries, plans, exercises };
}

function createMockAuthDbExecutor(): AuthDbExecutor {
  const recordsByDigest = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_API_KEY),
      {
        id: 'key-ro-1',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_API_KEY),
      {
        id: 'key-rw-1',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);
  return {
    async query(_sql: string, params: unknown[] = []) {
      const digest = String(params[0] ?? '');
      const row = recordsByDigest.get(digest);
      return { rows: row ? [row] : [] };
    },
  };
}

function makeBearer(tenantId: string): string {
  const token = signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SECRET
  );
  return `Bearer ${token}`;
}

function buildTestApp(opts?: { resilience?: TenantResilienceController }) {
  const mockPg = createStatefulMockPg();
  const repository = new F02WorkoutPlannerRepository(mockPg.clientFactory);
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/workout-planner',
    createF02WorkoutPlannerRouter({
      repository,
      authDbExecutor: createMockAuthDbExecutor(),
      signingSecret: TEST_SECRET,
      resilience: opts?.resilience,
    })
  );
  return { app, mockPg };
}

const VALID_PLAN_PAYLOAD = {
  plan_name: 'Hypertrophy Block A',
  progression_pct: 2.5,
  exercises: [
    {
      exercise_key: 'squat',
      exercise_name: 'Barbell Back Squat',
      target_sets: 4,
      target_reps: 6,
      base_weight_kg: 100,
      progression_step_kg: 2.5,
    },
    {
      exercise_key: 'rdl',
      exercise_name: 'Romanian Deadlift',
      target_sets: 3,
      target_reps: 8,
      base_weight_kg: 80,
      progression_step_kg: 2.5,
    },
  ],
  dependencies: [{ from: 'squat', to: 'rdl' }],
};

describe('R14-F02 Progressive Overload Workout Planner — Production Backend', () => {
  it('rejects missing credentials and spoofable role/permission headers with 401', async () => {
    const { app } = buildTestApp();

    const unauth = await request(app).get('/api/v2/workout-planner/plans');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHENTICATED');

    const spoofed = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-actor-roles', 'owner');
    expect(spoofed.status).toBe(401);
    expect(spoofed.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects read-only API key on writes and x-tenant-id mismatch with 403', async () => {
    const { app } = buildTestApp();

    const roWrite = await request(app)
      .post('/api/v2/workout-planner/plans')
      .set('x-api-key', READONLY_API_KEY)
      .send(VALID_PLAN_PAYLOAD);
    expect(roWrite.status).toBe(403);
    expect(roWrite.body.error.code).toBe('FORBIDDEN_ROLE');

    const tenantMismatch = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatch.status).toBe(403);
    expect(tenantMismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');
  });

  it('rejects invalid Zod payloads and cyclic exercise dependency DAGs with 400', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const badPayload = await request(app)
      .post('/api/v2/workout-planner')
      .set('Authorization', auth)
      .send({
        plan_name: '',
        progression_pct: 99,
        exercises: [],
      });
    expect(badPayload.status).toBe(400);
    expect(badPayload.body.error.code).toBe('VALIDATION_ERROR');

    const cyclicPayload = await request(app)
      .post('/api/v2/workout-planner/plans')
      .set('Authorization', auth)
      .send({
        ...VALID_PLAN_PAYLOAD,
        dependencies: [
          { from: 'squat', to: 'rdl' },
          { from: 'rdl', to: 'squat' },
        ],
      });
    expect(cyclicPayload.status).toBe(400);
    expect(cyclicPayload.body.error.code).toBe('CYCLE_DETECTED');
  });

  it('creates plan with CloudEvents 1.0, SHA-256 checksum, Idempotency-Key dedup, and real SQL', async () => {
    const { app, mockPg } = buildTestApp();

    const createRes = await request(app)
      .post('/api/v2/workout-planner/plans')
      .set('x-api-key', WRITE_API_KEY)
      .set('Idempotency-Key', 'idem-f02-001')
      .send(VALID_PLAN_PAYLOAD);

    expect(createRes.status).toBe(201);
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.plan.plan_name).toBe('Hypertrophy Block A');
    expect(createRes.body.plan.version).toBe(1);
    expect(createRes.body.plan.exercises).toHaveLength(2);
    expect(createRes.body.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    expect(createRes.body.cloud_event.type).toBe(
      'com.sparkyfitness.r14.f02.plan.created'
    );
    expect(typeof createRes.body.latency_ms).toBe('number');

    expect(
      mockPg.recordedQueries.some((q) =>
        q.sql.includes('INSERT INTO public.r14_f02_workout_plans')
      )
    ).toBe(true);
    expect(
      mockPg.recordedQueries.some((q) =>
        q.sql.includes('INSERT INTO public.r14_f02_plan_exercises')
      )
    ).toBe(true);

    const replayRes = await request(app)
      .post('/api/v2/workout-planner/plans')
      .set('x-api-key', WRITE_API_KEY)
      .set('Idempotency-Key', 'idem-f02-001')
      .send(VALID_PLAN_PAYLOAD);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.plan.id).toBe(createRes.body.plan.id);
    expect(mockPg.plans).toHaveLength(1);
  });

  it('supports list, get, optimistic locking 409/200, and cascading delete with 404 non-resurrection', async () => {
    const { app, mockPg } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/workout-planner/plans')
      .set('Authorization', auth)
      .send(VALID_PLAN_PAYLOAD);
    const planId = String(created.body.plan.id);

    const listRes = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', auth);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.plans[0].id).toBe(planId);

    const getRes = await request(app)
      .get(`/api/v2/workout-planner/plans/${planId}`)
      .set('Authorization', auth);
    expect(getRes.status).toBe(200);
    expect(getRes.body.plan.exercises).toHaveLength(2);

    const conflictRes = await request(app)
      .patch(`/api/v2/workout-planner/plans/${planId}`)
      .set('Authorization', auth)
      .send({ expected_version: 99, plan_name: 'Stale Write' });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('VERSION_CONFLICT');

    const updateRes = await request(app)
      .patch(`/api/v2/workout-planner/plans/${planId}`)
      .set('Authorization', auth)
      .send({
        expected_version: 1,
        plan_name: 'Hypertrophy Block B',
        progression_pct: 5,
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.plan.version).toBe(2);
    expect(updateRes.body.plan.plan_name).toBe('Hypertrophy Block B');
    expect(
      mockPg.recordedQueries.some(
        (q) =>
          q.sql.includes('UPDATE public.r14_f02_workout_plans') &&
          q.sql.includes('version = $3')
      )
    ).toBe(true);

    const deleteRes = await request(app)
      .delete(`/api/v2/workout-planner/plans/${planId}`)
      .set('Authorization', auth);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);
    expect(deleteRes.body.deleted_exercises_count).toBe(2);
    expect(mockPg.exercises).toHaveLength(0);
    expect(
      mockPg.recordedQueries.some((q) =>
        q.sql.includes('DELETE FROM public.r14_f02_plan_exercises')
      )
    ).toBe(true);

    const afterDeleteGet = await request(app)
      .get(`/api/v2/workout-planner/plans/${planId}`)
      .set('Authorization', auth);
    expect(afterDeleteGet.status).toBe(404);
    expect(afterDeleteGet.body.error.code).toBe('NOT_FOUND');

    const afterDeleteList = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', auth);
    expect(afterDeleteList.status).toBe(200);
    expect(afterDeleteList.body.count).toBe(0);
  });

  it('enforces per-tenant 429 rate limiting, SSE stream, and /healthz endpoint', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = buildTestApp({ resilience });
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const healthRes = await request(app)
      .get('/api/v2/workout-planner/healthz')
      .set('Authorization', authA);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.tenant_id).toBe(TENANT_A);

    const sseRes = await request(app)
      .get('/api/v2/workout-planner/stream')
      .set('Authorization', authA);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).toContain('event: plan.snapshot');

    const listOk = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', authA);
    expect(listOk.status).toBe(200);

    const rateLimited = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', authA);
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMITED');

    const tenantBOk = await request(app)
      .get('/api/v2/workout-planner/plans')
      .set('Authorization', authB);
    expect(tenantBOk.status).toBe(200);
  });
});
