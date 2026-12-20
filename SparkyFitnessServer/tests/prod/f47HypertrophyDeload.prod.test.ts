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
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF47HypertrophyDeloadRouter } from '../../routes/v2/f47HypertrophyDeloadRoutes.js';
import {
  type F47HypertrophyDeloadRow,
  PgHypertrophyDeloadRepository,
} from '../../workouts/hypertrophy/f47HypertrophyDeloadRepository.js';

const TEST_SECRET =
  'test-batch10-f47-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111147';
const TENANT_B = '22222222-2222-4222-8222-222222222247';
const WRITE_KEY = 'sk_live_f47_write_key_001';

function createMockDbHarness() {
  const rows: F47HypertrophyDeloadRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f47-a',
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

  let failNextQuery = false;
  const clientFactory = async (): Promise<DbClientLike> => ({
    async query(sql: string, params: unknown[] = []) {
      if (failNextQuery) {
        failNextQuery = false;
        throw new Error('simulated pg error');
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        ) &&
        sql.includes('idempotency_key = $2')
      ) {
        const [tenantId, idem] = params as [string, string];
        const found = rows.filter(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === idem &&
            r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (
        sql.includes(
          'INSERT INTO public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        )
      ) {
        const now = new Date().toISOString();
        const row: F47HypertrophyDeloadRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          mesocycle_name: String(params[2]),
          weekly_sets: Number(params[3]),
          estimated_1rm_kg: Number(params[4]),
          target_rpe: Number(params[5]),
          injury_risk_flag: Boolean(params[6]),
          auto_deload_triggered: Boolean(params[7]),
          pr_progression_pct: Number(params[8]),
          progression_digest: String(params[9]),
          status: String(params[10]),
          version: 1,
          payload_json: JSON.parse(String(params[11])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[12]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        ) &&
        sql.includes('ORDER BY created_at DESC')
      ) {
        const [tenantId, limit] = params as [string, number];
        return {
          rows: rows
            .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
            .slice(0, limit) as unknown as Record<string, unknown>[],
        };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        ) &&
        sql.includes('WHERE id = $1')
      ) {
        const [id, tenantId] = params as [string, string];
        const found = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        return {
          rows: found ? [found as unknown as Record<string, unknown>] : [],
        };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          mesocycleName,
          weeklySets,
          estimated1rmKg,
          targetRpe,
          injuryRiskFlag,
          autoDeloadTriggered,
          prProgressionPct,
          progressionDigest,
          status,
          payloadJson,
          auditChecksum,
        ] = params as [
          string,
          string,
          number,
          string,
          number,
          number,
          number,
          boolean,
          boolean,
          number,
          string,
          string,
          string,
          string,
        ];
        const target = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) return { rows: [] };
        target.mesocycle_name = mesocycleName;
        target.weekly_sets = weeklySets;
        target.estimated_1rm_kg = estimated1rmKg;
        target.target_rpe = targetRpe;
        target.injury_risk_flag = injuryRiskFlag;
        target.auto_deload_triggered = autoDeloadTriggered;
        target.pr_progression_pct = prProgressionPct;
        target.progression_digest = progressionDigest;
        target.status = status;
        target.payload_json = JSON.parse(payloadJson) as Record<
          string,
          unknown
        >;
        target.audit_checksum = auditChecksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_hypertrophy_deload_plans_f47'
        ) &&
        sql.includes('deleted_at = NOW()')
      ) {
        const [id, tenantId] = params as [string, string];
        const target = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        if (!target) return { rows: [] };
        target.deleted_at = new Date().toISOString();
        target.status = 'deleted';
        return { rows: [{ id: target.id }] };
      }
      return { rows: [] };
    },
    release() {},
  });

  return {
    authDb,
    clientFactory,
    triggerNextFailure: () => {
      failNextQuery = true;
    },
  };
}

function buildTestApp(maxTokens = 100) {
  const harness = createMockDbHarness();
  const repo = new PgHypertrophyDeloadRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/hypertrophy-deload',
    createF47HypertrophyDeloadRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F47 Adaptive Hypertrophy & Auto-Deload Coach', () => {
  it('1. rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/hypertrophy-deload')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        mesocycle_name: 'Hypertrophy Block A',
        weekly_sets: 16,
        estimated_1rm_kg: 120,
        target_rpe: 8,
      });
    expect(spoofed.status).toBe(403);
  });

  it('2. returns 400 RPE_CAP_EXCEEDED when injury_risk_flag is true and target_rpe is 8.5', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'Rehab Upper Block',
        weekly_sets: 12,
        estimated_1rm_kg: 100,
        target_rpe: 8.5,
        injury_risk_flag: true,
        pr_progression_pct: 20,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('RPE_CAP_EXCEEDED');
  });

  it('3. creates plan (201) with auto-deload, Epley 1RM, SHA-256 progression_digest, and SLA flag', async () => {
    const { app } = buildTestApp();
    const deloadRes = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'Peak Volume Block',
        weekly_sets: 25,
        lift_weight_kg: 100,
        lift_reps: 6,
        target_rpe: 8.5,
        injury_risk_flag: false,
        pr_progression_pct: 22,
        readiness_score: 70,
      });
    expect(deloadRes.status).toBe(201);
    expect(deloadRes.headers['cache-control']).toBe('no-store');
    expect(deloadRes.body.item.estimated_1rm_kg).toBe(120);
    expect(deloadRes.body.item.auto_deload_triggered).toBe(true);
    expect(deloadRes.body.recommended_sets).toBe(15);
    expect(deloadRes.body.item.status).toBe('deloading');
    expect(deloadRes.body.sla_met).toBe(true);
    expect(deloadRes.body.item.progression_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(deloadRes.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(deloadRes.body.event.specversion).toBe('1.0');

    const slaBreachRes = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'Maintenance Block',
        weekly_sets: 14,
        estimated_1rm_kg: 110,
        target_rpe: 7.5,
        injury_risk_flag: false,
        pr_progression_pct: 12,
        readiness_score: 80,
      });
    expect(slaBreachRes.status).toBe(201);
    expect(slaBreachRes.body.item.auto_deload_triggered).toBe(false);
    expect(slaBreachRes.body.item.status).toBe('sla_breach');
    expect(slaBreachRes.body.sla_met).toBe(false);
  });

  it('4. replays requests with the same Idempotency-Key without creating duplicates', async () => {
    const { app } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f47-1')
      .send({
        mesocycle_name: 'Hypertrophy Mesocycle 1',
        weekly_sets: 16,
        estimated_1rm_kg: 135,
        target_rpe: 8,
        injury_risk_flag: false,
        pr_progression_pct: 20,
      });
    expect(first.status).toBe(201);
    expect(first.body.idempotent_replay).toBe(false);

    const replay = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f47-1')
      .send({
        mesocycle_name: 'Hypertrophy Mesocycle 1',
        weekly_sets: 16,
        estimated_1rm_kg: 135,
        target_rpe: 8,
        injury_risk_flag: false,
        pr_progression_pct: 20,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
  });

  it('5. enforces optimistic locking and returns 409 on version conflict', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'Strength Hypertrophy',
        weekly_sets: 18,
        estimated_1rm_kg: 140,
        target_rpe: 8,
        pr_progression_pct: 19,
      });
    const id = created.body.item.id;

    const updated = await request(app)
      .patch(`/api/v2/prod/hypertrophy-deload/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        weekly_sets: 20,
        pr_progression_pct: 21,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.item.weekly_sets).toBe(20);
    expect(updated.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/hypertrophy-deload/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        weekly_sets: 22,
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('6. returns 404 non-resurrection after soft delete', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'Temporary Block',
        weekly_sets: 15,
        estimated_1rm_kg: 105,
        target_rpe: 7.5,
        pr_progression_pct: 20,
      });
    const id = created.body.item.id;

    const del = await request(app)
      .delete(`/api/v2/prod/hypertrophy-deload/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
    expect(del.body.event.specversion).toBe('1.0');

    const afterGet = await request(app)
      .get(`/api/v2/prod/hypertrophy-deload/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterGet.status).toBe(404);

    const afterPatch = await request(app)
      .patch(`/api/v2/prod/hypertrophy-deload/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, weekly_sets: 16 });
    expect(afterPatch.status).toBe(404);
  });

  it('7. enforces per-tenant rate limit (429), degraded fallback, and circuit breaker (503)', async () => {
    const { app } = buildTestApp(1);
    const r1 = await request(app)
      .get('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY);
    expect(r1.status).toBe(200);

    const r2 = await request(app)
      .get('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY);
    expect(r2.status).toBe(429);
    expect(r2.body.error.code).toBe('RATE_LIMITED');

    const { app: cbApp, harness: cbHarness } = buildTestApp(100);
    const token = signHmacToken(
      {
        sub: TENANT_B,
        tenantId: TENANT_B,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      TEST_SECRET
    );
    for (let i = 0; i < 5; i += 1) {
      cbHarness.triggerNextFailure();
      const deg = await request(cbApp)
        .get('/api/v2/prod/hypertrophy-deload')
        .set('Authorization', `Bearer ${token}`);
      expect(deg.status).toBe(200);
      expect(deg.body.degraded_fallback_used).toBe(true);
      expect(deg.body.status).toBe('degraded');
    }
    const open = await request(cbApp)
      .get('/api/v2/prod/hypertrophy-deload')
      .set('Authorization', `Bearer ${token}`);
    expect(open.status).toBe(503);
    expect(open.body.error.code).toBe('CIRCUIT_OPEN');
  });

  it('8. streams SSE snapshot on GET /stream', async () => {
    const { app } = buildTestApp();
    await request(app)
      .post('/api/v2/prod/hypertrophy-deload')
      .set('x-api-key', WRITE_KEY)
      .send({
        mesocycle_name: 'SSE Mesocycle',
        weekly_sets: 16,
        estimated_1rm_kg: 125,
        target_rpe: 8,
        pr_progression_pct: 20,
      });

    const sse = await request(app)
      .get('/api/v2/prod/hypertrophy-deload/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.headers['cache-control']).toBe('no-store');
    expect(sse.text).toContain('event: hypertrophy_deload_snapshot');
    expect(sse.text).toContain('SSE Mesocycle');
  });
});
