import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import {
  type F65CircadianSleepPlanRow,
  F65CircadianSleepRepository,
  type F65PlanStatus,
  type F65ScheduleMode,
} from '../../recovery/circadian/f65CircadianSleepRepository.js';
import { createF65CircadianSleepRouter } from '../../routes/v2/f65CircadianSleepRoutes.js';

const TEST_SECRET =
  'test-batch13-f65-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111165';
const WRITE_KEY = 'sk_live_f65_write_key_001';
const BASE_PATH = '/api/v2/prod/circadian-sleep';

function createMockDbHarness() {
  const rows: F65CircadianSleepPlanRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f65-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);

  const authDb: AuthDbExecutor = {
    async query(sql: string, params?: readonly unknown[]) {
      if (sql.includes('FROM public.api_key')) {
        const keyHash = String(params?.[0] ?? '');
        const match = apiKeyRows.get(keyHash);
        return { rows: match ? [match] : [] };
      }
      if (sql.includes('FROM public."user"')) {
        const uid = String(params?.[0] ?? '');
        return { rows: [{ id: uid, role: 'member', is_active: true }] };
      }
      return { rows: [] };
    },
  };

  const clientFactory = async (): Promise<DbClientLike> => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT * FROM') && sql.includes('idempotency_key')) {
        const [tenantId, idem] = params as [string, string];
        const found = rows.filter(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === idem &&
            r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('INSERT INTO')) {
        const now = new Date().toISOString();
        const row: F65CircadianSleepPlanRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          schedule_mode: String(params[2]) as F65ScheduleMode,
          timezone_shift_hours: Number(params[3]),
          avg_sleep_gain_minutes: Number(params[4]),
          light_exposure_window: String(params[5]),
          local_telemetry_only: Boolean(params[6]),
          trend_over_absolute: Boolean(params[7]),
          plan_digest: String(params[8]),
          status: String(params[9]) as F65PlanStatus,
          version: 1,
          payload_json: JSON.parse(String(params[10])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[11]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row] as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('SELECT * FROM') && sql.includes('WHERE id = $1')) {
        const [id, tenantId] = params as [string, string];
        const found = rows.filter(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (
        sql.includes('SELECT * FROM') &&
        sql.includes('ORDER BY created_at')
      ) {
        const [tenantId, limit] = params as [string, number];
        const found = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice(0, limit);
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('SET deleted_at = NOW()')) {
        const [id, tenantId] = params as [string, string];
        const found = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        if (!found) return { rows: [] };
        found.deleted_at = new Date().toISOString();
        found.status = 'deleted';
        return { rows: [{ id: found.id }] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_circadian_sleep_plans_f65'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          avgSleepGainMinutes,
          lightExposureWindow,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          string | null,
          F65PlanStatus | null,
          string,
        ];
        const found = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!found) return { rows: [] };
        if (avgSleepGainMinutes !== null) {
          found.avg_sleep_gain_minutes = avgSleepGainMinutes;
        }
        if (lightExposureWindow !== null) {
          found.light_exposure_window = lightExposureWindow;
        }
        if (status !== null) found.status = status;
        found.audit_checksum = checksum;
        found.version += 1;
        found.updated_at = new Date().toISOString();
        return { rows: [found] as unknown as Record<string, unknown>[] };
      }
      return { rows: [] };
    },
    release: () => undefined,
  });

  return { authDb, clientFactory };
}

function buildApp(resilience?: TenantResilienceController) {
  const { authDb, clientFactory } = createMockDbHarness();
  const app = express();
  app.use(express.json());
  app.use(
    BASE_PATH,
    createF65CircadianSleepRouter({
      repository: new F65CircadianSleepRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F65 Sleep Debt, Circadian & Jet-Lag Optimizer (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(`${BASE_PATH}/healthz`);
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F65');
    expect(health.body.status).toBe('ok');
    expect(health.body.degraded).toBe(false);
    expect(health.body.schema).toBe('recovery.circadian_sleep_plans.v1');
    expect(health.body.sla_target).toBe('+24m avg sleep gain');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(BASE_PATH);
    expect(unauth.status).toBe(401);
  });

  it('enforces LOCAL_TELEMETRY_REQUIRED (400) and TREND_MODE_REQUIRED (400)', async () => {
    const app = buildApp();
    const noLocal = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        schedule_mode: 'jet_lag',
        timezone_shift_hours: 6,
        avg_sleep_gain_minutes: 30,
        light_exposure_window: '07:00-08:30',
        local_telemetry_only: false,
        trend_over_absolute: true,
      });
    expect(noLocal.status).toBe(400);
    expect(noLocal.body.error.code).toBe('LOCAL_TELEMETRY_REQUIRED');

    const noTrend = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        schedule_mode: 'shift_work',
        timezone_shift_hours: -4,
        avg_sleep_gain_minutes: 28,
        light_exposure_window: '18:00-19:00',
        local_telemetry_only: true,
        trend_over_absolute: false,
      });
    expect(noTrend.status).toBe(400);
    expect(noTrend.body.error.code).toBe('TREND_MODE_REQUIRED');
  });

  it('creates circadian sleep plan with SHA-256 plan_digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      schedule_mode: 'jet_lag',
      timezone_shift_hours: 8,
      avg_sleep_gain_minutes: 32,
      light_exposure_window: '06:30-08:00',
      local_telemetry_only: true,
      trend_over_absolute: true,
    };

    const created = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f65-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('optimized');
    expect(created.body.item.plan_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.sleep_circadian_optimizer.v1'
    );

    const replay = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f65-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks plan as sla_breach when avg_sleep_gain_minutes < 24', async () => {
    const app = buildApp();
    const res = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        schedule_mode: 'standard',
        timezone_shift_hours: 0,
        avg_sleep_gain_minutes: 18,
        light_exposure_window: '07:15-08:00',
        local_telemetry_only: true,
        trend_over_absolute: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        schedule_mode: 'shift_work',
        timezone_shift_hours: -3,
        avg_sleep_gain_minutes: 24,
        light_exposure_window: '17:00-18:30',
        local_telemetry_only: true,
        trend_over_absolute: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, avg_sleep_gain_minutes: 30 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, avg_sleep_gain_minutes: 26 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelete.status).toBe(404);
  });

  it('enforces per-tenant rate limiting (429) and streams SSE snapshots', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const app = buildApp(resilience);

    const sse = await request(app)
      .get(`${BASE_PATH}/stream`)
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: circadian_sleep_snapshot');

    const second = await request(app)
      .get(BASE_PATH)
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get(BASE_PATH)
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
