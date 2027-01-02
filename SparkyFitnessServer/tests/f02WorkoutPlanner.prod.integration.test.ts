import { getRawOwnerPool } from '../db/poolManager.js';
import { randomUUID } from 'node:crypto';
import {
  databaseSuite,
  useFeatureTenants,
  featureGuards,
  setCapacity,
  tenantA as TENANT_A,
  tenantB as TENANT_B,
  persistedCount,
} from './helpers/featurePostgres.js';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it } from 'vitest';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../middleware/prodAuthGuard.js';
import { createF02WorkoutPlannerRouter } from '../routes/v2/f02WorkoutPlannerRoutes.js';

const TEST_SECRET = 'r14-f02-test-signing-secret-32chars!!';
const READONLY_API_KEY = 'sf_readonly_key_f02_test';
const WRITE_API_KEY = 'sf_write_key_f02_test';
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

function buildTestApp() {
  const app = express();
  app.use(express.json());
  const authDbExecutor = createMockAuthDbExecutor();
  app.use(
    [
      '/api/v2/workout-planner',
      '/api/v2/rj_sparky_fitness/progressive-overload-workout-planner',
    ],
    ...featureGuards('f02', TEST_SECRET, authDbExecutor),
    createF02WorkoutPlannerRouter({
      authDbExecutor,
      signingSecret: TEST_SECRET,
    })
  );
  return { app };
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

databaseSuite(
  'R14-F02 Progressive Overload Workout Planner — Production Backend',
  () => {
    useFeatureTenants();
    it('only advances from completed sets on the selected exercise and never from another tenant', async () => {
      const { app } = buildTestApp();
      const auth = makeBearer(TENANT_A);
      const db = getRawOwnerPool();
      const exercise = randomUUID();
      const entry = randomUUID();
      const base = '/api/v2/workout-planner';
      await db.query(
        "INSERT INTO public.exercises(id,name,user_id,category,source) VALUES($1,'Test squat',$2,'strength','manual')",
        [exercise, TENANT_A]
      );
      const lib = await request(app)
        .get(base + '/library?q=Test%20squat')
        .set('Authorization', auth)
        .expect(200);
      expect(
        lib.body.items.some((item: { id: string }) => item.id === exercise)
      ).toBe(true);
      const result = await request(app)
        .post(base + '/plans')
        .set('Authorization', auth)
        .send({
          ...VALID_PLAN_PAYLOAD,
          exercises: [
            {
              ...VALID_PLAN_PAYLOAD.exercises[0],
              exercise_key: exercise,
              exercise_name: 'Test squat',
              target_sets: 2,
            },
          ],
          dependencies: [],
        })
        .expect(201);
      const url =
        base + '/plans/' + String(result.body.plan.id) + '/progression';
      const read = () =>
        request(app).get(url).set('Authorization', auth).expect(200);
      await db.query(
        "INSERT INTO public.exercise_entries(id,user_id,exercise_id,exercise_name,duration_minutes,calories_burned,entry_date) VALUES($1,$2,$3,'Test squat',15,80,CURRENT_DATE)",
        [entry, TENANT_A, exercise]
      );
      await db.query(
        'INSERT INTO public.exercise_entry_sets(exercise_entry_id,set_number,reps,weight,completed_at) VALUES ($1,1,6,100,NOW()),($1,2,6,100,NULL)',
        [entry]
      );
      expect((await read()).body.items[0].next_weight_kg).toBe(100);
      await db.query(
        'UPDATE public.exercise_entry_sets SET completed_at=NOW() WHERE exercise_entry_id=$1 AND set_number=2',
        [entry]
      );
      const preview = (await read()).body;
      expect(preview.items[0].next_weight_kg).toBe(102.5);
      const apply = (review: string, expected_version = 1) =>
        request(app)
          .post(url)
          .set('Authorization', auth)
          .send({ review, expected_version });
      await apply('0'.repeat(64)).expect(409);
      const applied = await apply(preview.review).expect(200);
      expect(applied.body.plan.version).toBe(2);
      expect(applied.body.plan.exercises[0].base_weight_kg).toBe(102.5);
      await apply(preview.review).expect(409);
      await db.query(
        'UPDATE public.exercise_entry_sets SET weight=130 WHERE exercise_entry_id=$1',
        [entry]
      );
      const repeated = (await read()).body;
      expect(repeated.items[0].next_weight_kg).toBe(102.5);
      await apply(repeated.review, 2).expect(409);
      await request(app)
        .get(url)
        .set('Authorization', makeBearer(TENANT_B))
        .expect(404);
    });
    it('returns one creation, a matching concurrent replay and a conflict on a changed request', async () => {
      const { app } = buildTestApp();
      const data = VALID_PLAN_PAYLOAD;
      const send = (input: typeof data) =>
        request(app)
          .post('/api/v2/workout-planner/plans')
          .set('Authorization', makeBearer(TENANT_A))
          .set('Idempotency-Key', 'race')
          .send(input);
      const [a, b] = await Promise.all([send(data), send(data)]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.plan.id).toBe(b.body.plan.id);
      expect((await send({ ...data, plan_name: 'Another' })).status).toBe(409);
    });
    it('validates dependency-only edits against persisted exercises', async () => {
      const { app } = buildTestApp();
      const auth = makeBearer(TENANT_A);
      const base = '/api/v2/workout-planner/plans';
      const created = await request(app)
        .post(base)
        .set('Authorization', auth)
        .send(VALID_PLAN_PAYLOAD)
        .expect(201);
      const edit = (to: string) =>
        request(app)
          .patch(base + '/' + created.body.plan.id)
          .set('Authorization', auth)
          .send({ expected_version: 1, dependencies: [{ from: 'rdl', to }] });
      expect((await edit('unknown')).status).toBe(400);
      expect((await edit('squat')).status).toBe(200);
    });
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
      const { app } = buildTestApp();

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

      const replayRes = await request(app)
        .post('/api/v2/workout-planner/plans')
        .set('x-api-key', WRITE_API_KEY)
        .set('Idempotency-Key', 'idem-f02-001')
        .send(VALID_PLAN_PAYLOAD);

      expect(replayRes.status).toBe(200);
      expect(replayRes.body.idempotent_replay).toBe(true);
      expect(replayRes.body.plan.id).toBe(createRes.body.plan.id);
      expect(await persistedCount('r14_f02_workout_plans')).toBe(1);
      expect(await persistedCount('r14_f02_plan_exercises')).toBe(2);
    });

    it('supports list, get, optimistic locking 409/200, and cascading delete with 404 non-resurrection', async () => {
      const { app } = buildTestApp();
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

      const deleteRes = await request(app)
        .delete(`/api/v2/workout-planner/plans/${planId}`)
        .set('Authorization', auth);
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.deleted).toBe(true);
      expect(deleteRes.body.deleted_exercises_count).toBe(2);
      expect(await persistedCount('r14_f02_plan_exercises')).toBe(0);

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
      const { app } = buildTestApp();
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
      const cursorList = String(sseRes.text)
        .split('\n')
        .filter((line) => line.startsWith('id: '))
        .map((line) => line.slice(4));
      expect(cursorList.length).toBeGreaterThan(1);
      expect(sseRes.text).toContain('retry: 2000');
      expect(cursorList[0]).toMatch(/^[a-f0-9]{64}:1$/);
      const resume = (cursor: string) =>
        request(app)
          .get('/api/v2/workout-planner/stream')
          .set('Authorization', authA)
          .set('Last-Event-ID', cursor);
      const rest = await resume(cursorList[0]).expect(200);
      expect(rest.text).not.toContain('id: ' + cursorList[0] + '\n');
      expect(rest.text).toContain('id: ' + cursorList[1] + '\n');
      await resume(cursorList[cursorList.length - 1]).expect(204);
      await resume('bad').expect(400);
      const replacement = await resume('0'.repeat(64) + ':1').expect(200);
      expect(replacement.text).toContain('id: ' + cursorList[0] + '\n');
      expect(sseRes.headers['content-type']).toContain('text/event-stream');
      expect(sseRes.text).toContain('event: plan.snapshot');

      const listOk = await request(app)
        .get('/api/v2/workout-planner/plans')
        .set('Authorization', authA);
      expect(listOk.status).toBe(200);

      await setCapacity('f02', 0);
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
  }
);
