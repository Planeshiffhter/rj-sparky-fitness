import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type F25AssignmentStatus,
  type F25ExperimentAssignmentRow,
  F25FeatureFlagsRepository,
  computeStickyBucket,
  evaluateVariant,
} from '../../flags/growthbook/f25FeatureFlagsRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF25FeatureFlagsRouter } from '../../routes/v2/f25FeatureFlagsRoutes.js';

const TENANT_A = '00000000-0000-4000-8000-000000002501';
const TENANT_B = '00000000-0000-4000-8000-000000002502';
const SECRET =
  'f25-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f25_readonly_key_001';
const WRITE_KEY = 'sk_live_f25_write_key_002';

function makeBearer(tenantId: string): string {
  return `Bearer ${signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    SECRET
  )}`;
}

function createMockAuthDb(): AuthDbExecutor {
  const rowsByHash = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_KEY),
      {
        id: 'k-f25-ro',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'k-f25-rw',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);
  return {
    async query(_sql: string, params: unknown[] = []) {
      const found = rowsByHash.get(String(params[0] ?? ''));
      return { rows: found ? [found] : [] };
    },
  };
}

function createMockPg() {
  const rows: F25ExperimentAssignmentRow[] = [];
  let shouldFail = false;
  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      if (shouldFail) {
        throw new Error('simulated database outage');
      }
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const match = rows.find(
          (r) =>
            r.tenant_id === String(params[0]) &&
            r.idempotency_key === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith(
          'INSERT INTO public.rj_sparky_fitness_experiment_assignments_f25'
        )
      ) {
        const now = new Date().toISOString();
        const row: F25ExperimentAssignmentRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          flag_key: String(params[2]),
          subject_key: String(params[3]),
          rollout_percentage: Number(params[4]),
          bucket_value: Number(params[5]),
          assigned_variant: String(params[6]),
          eval_latency_us: Number(params[7]),
          status: String(params[8]) as F25AssignmentStatus,
          version: 1,
          payload_json: JSON.parse(String(params[9])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[10]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE id = $1')
      ) {
        const match = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1')
      ) {
        const matched = rows.filter(
          (r) => r.tenant_id === String(params[0]) && r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_experiment_assignments_f25'
        ) &&
        normalized.includes('version = $3')
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        if (params[3] !== null) {
          const nextRollout = Number(params[3]);
          row.rollout_percentage = nextRollout;
          row.assigned_variant = evaluateVariant(row.bucket_value, nextRollout);
        }
        if (params[4] !== null) {
          row.status = String(params[4]) as F25AssignmentStatus;
        }
        if (params[5] !== null) {
          row.payload_json = JSON.parse(String(params[5])) as Record<
            string,
            unknown
          >;
        }
        row.audit_checksum = String(params[6]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_experiment_assignments_f25'
        ) &&
        normalized.includes("status = 'deleted'")
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        row.deleted_at = new Date().toISOString();
        row.status = 'deleted';
        return { rows: [{ id: row.id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {
      // no-op
    },
  };
  const clientFactory: DbClientFactory = async () => client;
  return {
    clientFactory,
    rows,
    setShouldFail(value: boolean) {
      shouldFail = value;
    },
  };
}

function buildTestApp(opts?: {
  maxTokens?: number;
  failureThreshold?: number;
}) {
  const mockPg = createMockPg();
  const app = express();
  app.use(express.json());
  const router = createF25FeatureFlagsRouter({
    repository: new F25FeatureFlagsRepository(mockPg.clientFactory),
    resilience: new TenantResilienceController({
      maxTokens: opts?.maxTokens ?? 100,
      refillPerSec: 0,
      failureThreshold: opts?.failureThreshold ?? 5,
    }),
    authOptions: { signingSecret: SECRET, dbExecutor: createMockAuthDb() },
  });
  app.use('/api/v2/feature-flags', router);
  return { app, mockPg };
}

describe('R14-F25 R16 Feature Flags & Controlled Rollout SDK — Production Backend', () => {
  it('exposes public /healthz endpoint with SLA metadata', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/feature-flags/healthz');
    expect(res.status).toBe(200);
    expect(res.body.feature).toBe('R14-F25');
    expect(res.body.status).toBe('ok');
    expect(res.body.eval_latency_sla_us).toBe(2000);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('enforces 401/403 auth guard and blocks spoofed headers and read-only keys', async () => {
    const { app } = buildTestApp();
    expect(
      (
        await request(app)
          .get('/api/v2/feature-flags/assignments')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/feature-flags/assignments')
          .set('x-api-key', READONLY_KEY)
          .send({ flag_key: 'coach-v2', subject_key: 'user-1' })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/feature-flags/assignments')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('validates Zod payloads and returns 400 for invalid input', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/feature-flags/assignments')
          .set('Authorization', auth)
          .send({ flag_key: '', subject_key: 'user-1', rollout_percentage: 50 })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/v2/feature-flags/assignments')
          .set('Authorization', auth)
          .send({
            flag_key: 'coach-v2',
            subject_key: 'user-1',
            rollout_percentage: 101,
          })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/v2/feature-flags/assignments')
          .set('Authorization', auth)
          .send({
            flag_key: 'coach-v2',
            subject_key: 'user-1',
            status: 'deleted',
          })
      ).status
    ).toBe(400);
  });

  it('computes deterministic SHA-256 sticky bucket and variant assignment', () => {
    const b1 = computeStickyBucket(TENANT_A, 'ai_coach_v2', 'subject-42');
    const b2 = computeStickyBucket(TENANT_A, 'ai_coach_v2', 'subject-42');
    const bOtherTenant = computeStickyBucket(
      TENANT_B,
      'ai_coach_v2',
      'subject-42'
    );

    expect(b1).toBe(b2);
    expect(b1).toBeGreaterThanOrEqual(0);
    expect(b1).toBeLessThan(10000);
    expect(bOtherTenant).not.toBe(b1);

    expect(evaluateVariant(0, 0)).toBe('control');
    expect(evaluateVariant(9999, 100)).toBe('treatment');
    expect(evaluateVariant(2499, 25)).toBe('treatment');
    expect(evaluateVariant(2500, 25)).toBe('control');
  });

  it('creates assignment (201) with checksum, SLA latency, CloudEvent, and replays idempotently (200)', async () => {
    const { app, mockPg } = buildTestApp();
    const expectedBucket = computeStickyBucket(
      TENANT_A,
      'meal_planner_v2',
      'user-101'
    );
    const expectedVariant = evaluateVariant(expectedBucket, 50);

    const created = await request(app)
      .post('/api/v2/feature-flags/assignments')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f25-1')
      .send({
        flag_key: 'meal_planner_v2',
        subject_key: 'user-101',
        rollout_percentage: 50,
        metadata: { env: 'prod' },
      });

    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.idempotent_replay).toBe(false);
    expect(created.body.item.bucket_value).toBe(expectedBucket);
    expect(created.body.item.assigned_variant).toBe(expectedVariant);
    expect(created.body.item.eval_latency_us).toBeGreaterThanOrEqual(0);
    expect(created.body.item.eval_latency_us).toBeLessThan(2000);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.audit_checksum).toHaveLength(64);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.feature_flags_controlled_rollout.v1'
    );

    const replay = await request(app)
      .post('/api/v2/feature-flags/assignments')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f25-1')
      .send({
        flag_key: 'meal_planner_v2',
        subject_key: 'user-101',
        rollout_percentage: 50,
      });

    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
    expect(mockPg.rows).toHaveLength(1);
  });

  it('lists and gets assignments with strict tenant isolation', async () => {
    const { app } = buildTestApp();
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const created = await request(app)
      .post('/api/v2/feature-flags/assignments')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'idem-f25-list')
      .send({
        flag_key: 'dark_mode_v3',
        subject_key: 'user-202',
        rollout_percentage: 100,
      });
    const id = String(created.body.item.id);

    const listA = await request(app)
      .get('/api/v2/feature-flags/assignments')
      .set('Authorization', authA);
    expect(listA.status).toBe(200);
    expect(listA.body.count).toBe(1);

    const getA = await request(app)
      .get(`/api/v2/feature-flags/assignments/${id}`)
      .set('Authorization', authA);
    expect(getA.status).toBe(200);
    expect(getA.body.item.assigned_variant).toBe('treatment');

    const getB = await request(app)
      .get(`/api/v2/feature-flags/assignments/${id}`)
      .set('Authorization', authB);
    expect(getB.status).toBe(404);
  });

  it('supports optimistic locking (200/409), SSE /stream, and soft-delete non-resurrection (404)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/feature-flags/assignments')
      .set('Authorization', auth)
      .set('Idempotency-Key', 'idem-f25-lifecycle')
      .send({
        flag_key: 'rollout_gate',
        subject_key: 'user-303',
        rollout_percentage: 0,
      });
    const id = String(created.body.item.id);
    expect(created.body.item.assigned_variant).toBe('control');

    const conflict = await request(app)
      .patch(`/api/v2/feature-flags/assignments/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 9, rollout_percentage: 100 });
    expect(conflict.status).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/feature-flags/assignments/${id}`)
      .set('Authorization', auth)
      .send({
        expected_version: 1,
        rollout_percentage: 100,
        status: 'paused',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.item.assigned_variant).toBe('treatment');
    expect(updated.body.item.status).toBe('paused');

    const sse = await request(app)
      .get(`/api/v2/feature-flags/assignments/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: flag.assignment');
    expect(sse.text).toContain('event: flag.done');

    const deleted = await request(app)
      .delete(`/api/v2/feature-flags/assignments/${id}`)
      .set('Authorization', auth);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);

    expect(
      (
        await request(app)
          .get(`/api/v2/feature-flags/assignments/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v2/feature-flags/assignments/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 2, status: 'active' })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v2/feature-flags/assignments/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('enforces 429 rate limiting and per-tenant 503 circuit breaker with degraded fallback', async () => {
    const rateApp = buildTestApp({ maxTokens: 1 }).app;
    const authA = makeBearer(TENANT_A);
    expect(
      (
        await request(rateApp)
          .get('/api/v2/feature-flags/assignments')
          .set('Authorization', authA)
      ).status
    ).toBe(200);
    expect(
      (
        await request(rateApp)
          .get('/api/v2/feature-flags/assignments')
          .set('Authorization', authA)
      ).status
    ).toBe(429);

    const { app: cbApp, mockPg } = buildTestApp({
      maxTokens: 20,
      failureThreshold: 2,
    });
    mockPg.setShouldFail(true);

    const degraded = await request(cbApp)
      .get('/api/v2/feature-flags/assignments')
      .set('Authorization', authA);
    expect(degraded.status).toBe(200);
    expect(degraded.body.degraded_fallback_used).toBe(true);
    expect(degraded.body.status).toBe('degraded');

    const tripped = await request(cbApp)
      .get('/api/v2/feature-flags/assignments')
      .set('Authorization', authA);
    expect(tripped.status).toBe(503);
    expect(tripped.body.error.code).toBe('CIRCUIT_OPEN');
    expect(tripped.body.degraded).toBe(true);

    mockPg.setShouldFail(false);
    const tenantB = await request(cbApp)
      .get('/api/v2/feature-flags/assignments')
      .set('Authorization', makeBearer(TENANT_B));
    expect(tenantB.status).toBe(200);
    expect(tenantB.body.degraded).toBe(false);
  });
});
