import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F79EconomicsStatus,
  type F79GpuTier,
  type F79OpenWeightEconomicsRow,
  F79OpenWeightEconomicsRepository,
} from '../../ai/economics/f79OpenWeightEconomicsRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF79OpenWeightEconomicsRouter } from '../../routes/v2/f79OpenWeightEconomicsRoutes.js';

const TEST_SECRET =
  'test-batch16-f79-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111179';
const WRITE_KEY = 'sk_live_f79_write_key_001';
const BASE_PATH = '/api/v2/prod/openweight-economics';

function createMockDbHarness() {
  const rows: F79OpenWeightEconomicsRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f79-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['admin'] }),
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
        return { rows: [{ id: uid, role: 'admin', is_active: true }] };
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
        const row: F79OpenWeightEconomicsRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          model_id: String(params[2]),
          weight_license: String(params[3]),
          gpu_tier: String(params[4]) as F79GpuTier,
          cost_per_active_user_usd: Number(params[5]),
          gross_margin_pct: Number(params[6]),
          qwen3_guard_enabled: Boolean(params[7]),
          economics_digest: String(params[8]),
          status: String(params[9]) as F79EconomicsStatus,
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
        sql.includes('UPDATE public.rj_sparky_fitness_openweight_economics_f79')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          costPerActiveUserUsd,
          grossMarginPct,
          gpuTier,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          F79GpuTier | null,
          F79EconomicsStatus | null,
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
        if (costPerActiveUserUsd !== null) {
          found.cost_per_active_user_usd = costPerActiveUserUsd;
        }
        if (grossMarginPct !== null) found.gross_margin_pct = grossMarginPct;
        if (gpuTier !== null) found.gpu_tier = gpuTier;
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
    createF79OpenWeightEconomicsRouter({
      repository: new F79OpenWeightEconomicsRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F79 Open-Weight AI Model Research & Unit Economics (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(`${BASE_PATH}/healthz`);
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F79');
    expect(health.body.schema).toBe('ai.openweight_economics.v1');
    expect(health.body.sla_target).toBe(
      '<= $0.06/user/mo & >= 95% gross margin'
    );
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(BASE_PATH);
    expect(unauth.status).toBe(401);
  });

  it('blocks quarantined models (403 QUARANTINED_MODEL_LICENSE_BLOCKED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        model_id: 'google/timesfm-3.0-pytorch',
        weight_license: 'non-commercial',
        gpu_tier: 'budget_l4',
        cost_per_active_user_usd: 0.04,
        gross_margin_pct: 96,
        qwen3_guard_enabled: true,
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('QUARANTINED_MODEL_LICENSE_BLOCKED');
  });

  it('rejects records without Qwen3 Guard enabled (400 MEDICAL_SAFETY_GUARD_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        model_id: 'Qwen3-VL-8B',
        weight_license: 'Apache-2.0',
        gpu_tier: 'balanced_a40',
        cost_per_active_user_usd: 0.04,
        gross_margin_pct: 96.5,
        qwen3_guard_enabled: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MEDICAL_SAFETY_GUARD_REQUIRED');
  });

  it('creates Apache-2.0 Qwen3-VL-8B record with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      model_id: 'Qwen3-VL-8B',
      weight_license: 'Apache-2.0',
      gpu_tier: 'budget_l4',
      cost_per_active_user_usd: 0.045,
      gross_margin_pct: 96.2,
      qwen3_guard_enabled: true,
      metadata: { quant: 'fp8' },
    };

    const created = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f79-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('approved');
    expect(created.body.item.economics_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.openweight_ai_economics.v1'
    );

    const replay = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f79-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when cost_per_active_user_usd exceeds 0.06', async () => {
    const app = buildApp();
    const res = await request(app)
      .post(BASE_PATH)
      .set('x-api-key', WRITE_KEY)
      .send({
        model_id: 'Qwen3-VL-8B',
        weight_license: 'Apache-2.0',
        gpu_tier: 'enterprise_h100',
        cost_per_active_user_usd: 0.09,
        gross_margin_pct: 95.5,
        qwen3_guard_enabled: true,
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
        model_id: 'Qwen3-VL-8B',
        weight_license: 'Apache-2.0',
        gpu_tier: 'balanced_a40',
        cost_per_active_user_usd: 0.05,
        gross_margin_pct: 95.8,
        qwen3_guard_enabled: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, cost_per_active_user_usd: 0.04 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`${BASE_PATH}/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, cost_per_active_user_usd: 0.03 });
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
    expect(sse.text).toContain('event: openweight_economics_snapshot');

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
