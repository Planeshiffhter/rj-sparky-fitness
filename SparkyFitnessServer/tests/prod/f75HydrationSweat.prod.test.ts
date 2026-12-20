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
  type F75HydrationSweatRow,
  F75HydrationSweatRepository,
} from '../../hydration/sweat/f75HydrationSweatRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF75HydrationSweatRouter } from '../../routes/v2/f75HydrationSweatRoutes.js';

const TEST_SECRET =
  'test-batch15-f75-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111175';
const WRITE_KEY = 'sk_live_f75_write_key_001';

function createMockDbHarness() {
  const rows: F75HydrationSweatRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f75-a',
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
        const row: F75HydrationSweatRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          ambient_temp_c: Number(params[2]),
          sweat_rate_l_per_hr: Number(params[3]),
          sodium_mg_per_hr: Number(params[4]),
          fluid_loss_error_pct: Number(params[5]),
          coarse_weather_loc_only: Boolean(params[6]),
          weigh_in_calibrated: Boolean(params[7]),
          model_digest: String(params[8]),
          status: String(params[9]) as F75HydrationSweatRow['status'],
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
          'UPDATE public.rj_sparky_fitness_hydration_sweat_models_f75'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          fluidLossErrorPct,
          sweatRateLPerHr,
          sodiumMgPerHr,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          number | null,
          F75HydrationSweatRow['status'] | null,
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
        if (fluidLossErrorPct !== null) {
          found.fluid_loss_error_pct = fluidLossErrorPct;
        }
        if (sweatRateLPerHr !== null) {
          found.sweat_rate_l_per_hr = sweatRateLPerHr;
        }
        if (sodiumMgPerHr !== null) found.sodium_mg_per_hr = sodiumMgPerHr;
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
    '/api/v2/prod/hydration-sweat-models',
    createF75HydrationSweatRouter({
      repository: new F75HydrationSweatRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F75 Hydration, Electrolytes & Sweat-Rate Modeler (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/hydration-sweat-models/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F75');
    expect(health.body.schema).toBe('hydration.sweat_rate_modeler.v1');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/hydration-sweat-models'
    );
    expect(unauth.status).toBe(401);
  });

  it('rejects missing coarse location (400) and missing weigh-in calibration (400)', async () => {
    const app = buildApp();
    const noCoarseLoc = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .send({
        ambient_temp_c: 28,
        sweat_rate_l_per_hr: 1.2,
        sodium_mg_per_hr: 950,
        fluid_loss_error_pct: 6.5,
        coarse_weather_loc_only: false,
        weigh_in_calibrated: true,
      });
    expect(noCoarseLoc.status).toBe(400);
    expect(noCoarseLoc.body.error.code).toBe('COARSE_LOCATION_ONLY_REQUIRED');

    const noCalibration = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .send({
        ambient_temp_c: 28,
        sweat_rate_l_per_hr: 1.2,
        sodium_mg_per_hr: 950,
        fluid_loss_error_pct: 6.5,
        coarse_weather_loc_only: true,
        weigh_in_calibrated: false,
      });
    expect(noCalibration.status).toBe(400);
    expect(noCalibration.body.error.code).toBe('WEIGH_IN_CALIBRATION_REQUIRED');
  });

  it('creates hydration sweat model with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      ambient_temp_c: 30.5,
      sweat_rate_l_per_hr: 1.45,
      sodium_mg_per_hr: 1100,
      fluid_loss_error_pct: 5.2,
      coarse_weather_loc_only: true,
      weigh_in_calibrated: true,
      metadata: { humidity_pct: 68 },
    };

    const created = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f75-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('calibrated');
    expect(created.body.item.model_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.hydration_sweat_modeler.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f75-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when fluid_loss_error_pct is >= 10', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .send({
        ambient_temp_c: 33,
        sweat_rate_l_per_hr: 1.8,
        sodium_mg_per_hr: 1350,
        fluid_loss_error_pct: 10,
        coarse_weather_loc_only: true,
        weigh_in_calibrated: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY)
      .send({
        ambient_temp_c: 26,
        sweat_rate_l_per_hr: 1.1,
        sodium_mg_per_hr: 820,
        fluid_loss_error_pct: 4.8,
        coarse_weather_loc_only: true,
        weigh_in_calibrated: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/hydration-sweat-models/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, fluid_loss_error_pct: 3.9 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/hydration-sweat-models/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, fluid_loss_error_pct: 8.5 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/hydration-sweat-models/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/hydration-sweat-models/${id}`)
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
      .get('/api/v2/prod/hydration-sweat-models/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: hydration_sweat_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/hydration-sweat-models')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
