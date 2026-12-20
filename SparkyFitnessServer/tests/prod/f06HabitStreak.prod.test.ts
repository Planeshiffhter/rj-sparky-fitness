import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F06HabitStreakRepository,
  type F06HabitStreakRow,
} from '../../core/habit/f06HabitStreakRepository.js';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF06HabitStreakRouter } from '../../routes/v2/f06HabitStreakRoutes.js';

const TENANT_A = '00000000-0000-4000-8000-000000000601';
const TENANT_B = '00000000-0000-4000-8000-000000000602';
const SECRET =
  'f06-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f06_readonly_key_001';
const WRITE_KEY = 'sk_live_f06_write_key_002';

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
        id: 'k-ro',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'k-rw',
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
  const rows: F06HabitStreakRow[] = [];
  const recordedQueries: Array<{ sql: string; params: unknown[] }> = [];

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedQueries.push({ sql: normalized, params });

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

      if (normalized.startsWith('INSERT INTO public.r14_f06_habit_streaks')) {
        const now = new Date().toISOString();
        const row: F06HabitStreakRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          habit_name: String(params[2]),
          category: String(params[3]),
          current_streak: Number(params[4]),
          longest_streak: Number(params[5]),
          coaching_prompt: String(params[6]),
          rrf_score: Number(params[7]),
          status: 'active',
          version: 1,
          payload_json: JSON.parse(String(params[8])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[9]),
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
        normalized.startsWith('UPDATE public.r14_f06_habit_streaks') &&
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
        if (params[3] !== null) row.habit_name = String(params[3]);
        if (params[4] !== null) row.current_streak = Number(params[4]);
        if (params[7] !== null) row.status = String(params[7]);
        row.audit_checksum = String(params[8]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f06_habit_streaks') &&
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
  return { clientFactory, rows, recordedQueries };
}

function buildTestApp(maxTokens = 100) {
  const mockPg = createMockPg();
  const app = express();
  app.use(express.json());
  const router = createF06HabitStreakRouter({
    repository: new F06HabitStreakRepository(mockPg.clientFactory),
    resilience: new TenantResilienceController({ maxTokens, refillPerSec: 0 }),
    authOptions: {
      signingSecret: SECRET,
      dbExecutor: createMockAuthDb(),
    },
  });
  app.use('/api/v2/habit-streaks', router);
  app.use('/api/v2/rj_sparky_fitness/habit-streaks-adaptive-coaching', router);
  return { app, mockPg };
}

describe('R14-F06 Habit Streaks & Adaptive Coaching — Production Backend', () => {
  it('enforces 401/403 fail-closed auth and rejects spoofable headers and read-only keys', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/habit-streaks/streaks')
      .set('x-tenant-id', TENANT_A)
      .set('x-actor-roles', 'admin');
    expect(unauth.status).toBe(401);

    const roWrite = await request(app)
      .post('/api/v2/habit-streaks/streaks')
      .set('x-api-key', READONLY_KEY)
      .send({ habit_name: 'Morning Run' });
    expect(roWrite.status).toBe(403);

    const crossTenant = await request(app)
      .get('/api/v2/habit-streaks/streaks')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-tenant-id', TENANT_B);
    expect(crossTenant.status).toBe(403);
  });

  it('validates Zod payloads (400), creates with RRF + CloudEvents + Idempotency-Key dedup, and supports CRUD + 409 + soft-delete', async () => {
    const { app, mockPg } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const invalid = await request(app)
      .post('/api/v2/habit-streaks/streaks')
      .set('Authorization', auth)
      .send({ habit_name: '' });
    expect(invalid.status).toBe(400);

    const created = await request(app)
      .post('/api/v2/rj_sparky_fitness/habit-streaks-adaptive-coaching/streaks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f06-1')
      .send({
        habit_name: 'Hydration 3L',
        current_streak: 7,
        longest_streak: 14,
      });
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.item.rrf_score).toBeGreaterThan(0);
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.habit_streaks_adaptive_coaching.v1'
    );

    const replay = await request(app)
      .post('/api/v2/habit-streaks/streaks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f06-1')
      .send({
        habit_name: 'Hydration 3L',
        current_streak: 7,
        longest_streak: 14,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(mockPg.rows).toHaveLength(1);

    const id = String(created.body.item.id);
    const conflict = await request(app)
      .patch(`/api/v2/habit-streaks/streaks/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 99, current_streak: 8 });
    expect(conflict.status).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/habit-streaks/streaks/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 1, current_streak: 8 });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);

    const sse = await request(app)
      .get(`/api/v2/habit-streaks/streaks/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: habit.progress');

    const del = await request(app)
      .delete(`/api/v2/habit-streaks/streaks/${id}`)
      .set('Authorization', auth);
    expect(del.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/habit-streaks/streaks/${id}`)
      .set('Authorization', auth);
    expect(afterDel.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting and exposes /healthz', async () => {
    const { app } = buildTestApp(1);
    const health = await request(app).get('/api/v2/habit-streaks/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F06');

    const auth = makeBearer(TENANT_A);
    const first = await request(app)
      .get('/api/v2/habit-streaks/streaks')
      .set('Authorization', auth);
    expect(first.status).toBe(200);
    const second = await request(app)
      .get('/api/v2/habit-streaks/streaks')
      .set('Authorization', auth);
    expect(second.status).toBe(429);
  });
});
