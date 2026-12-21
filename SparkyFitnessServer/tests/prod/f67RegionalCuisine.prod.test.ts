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
  F67RegionalCuisineRepository,
  type F67RegionalCuisineRow,
} from '../../nutrition/regional/f67RegionalCuisineRepository.js';
import { createF67RegionalCuisineRouter } from '../../routes/v2/f67RegionalCuisineRoutes.js';

const TEST_SECRET =
  'test-batch14-f67-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111167';
const WRITE_KEY = 'sk_live_f67_write_key_001';

function createMockDbHarness() {
  const rows: F67RegionalCuisineRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f67-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['nutritionist'] }),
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
        return { rows: [{ id: uid, role: 'nutritionist', is_active: true }] };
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
        const row: F67RegionalCuisineRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          region_code: params[2] as F67RegionalCuisineRow['region_code'],
          dish_name: String(params[3]),
          macro_accuracy_pct: Number(params[4]),
          confidence_band_pct: Number(params[5]),
          community_verified: Boolean(params[6]),
          r42_ontology_linked: Boolean(params[7]),
          dish_graph_digest: String(params[8]),
          status: params[9] as F67RegionalCuisineRow['status'],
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
          'UPDATE public.rj_sparky_fitness_regional_cuisine_graph_f67'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          macroAccuracyPct,
          confidenceBandPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          F67RegionalCuisineRow['status'] | null,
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
        if (macroAccuracyPct !== null) {
          found.macro_accuracy_pct = macroAccuracyPct;
        }
        if (confidenceBandPct !== null) {
          found.confidence_band_pct = confidenceBandPct;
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
    '/api/v2/prod/regional-cuisine-graph',
    createF67RegionalCuisineRouter({
      repository: new F67RegionalCuisineRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F67 Regional Cuisine & Street-Food Nutrition Graph (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/regional-cuisine-graph/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F67');
    expect(health.body.schema).toBe('nutrition.regional_cuisine_graph.v1');
    expect(health.body.sla_target).toBe('> 92% regional macro accuracy');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/regional-cuisine-graph'
    );
    expect(unauth.status).toBe(401);
  });

  it('rejects unverified community entries (400 COMMUNITY_VERIFICATION_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .send({
        region_code: 'india',
        dish_name: 'Amritsari Kulcha',
        confidence_band_pct: 6,
        community_verified: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('COMMUNITY_VERIFICATION_REQUIRED');
  });

  it('rejects out-of-range confidence bands (400 CONFIDENCE_BAND_REQUIRED)', async () => {
    const app = buildApp();
    const low = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .send({
        region_code: 'apac',
        dish_name: 'Pad Thai Street Cart',
        confidence_band_pct: 0,
        community_verified: true,
      });
    expect(low.status).toBe(400);
    expect(low.body.error.code).toBe('CONFIDENCE_BAND_REQUIRED');

    const high = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .send({
        region_code: 'latam',
        dish_name: 'Al Pastor Taco',
        confidence_band_pct: 55,
        community_verified: true,
      });
    expect(high.status).toBe(400);
    expect(high.body.error.code).toBe('CONFIDENCE_BAND_REQUIRED');
  });

  it('creates dish node with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      region_code: 'india',
      dish_name: 'Chole Bhature',
      macro_accuracy_pct: 95.5,
      confidence_band_pct: 7.5,
      community_verified: true,
      r42_ontology_linked: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f67-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('verified');
    expect(created.body.item.dish_graph_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.regional_cuisine_graph.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f67-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when macro_accuracy_pct is <= 92', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .send({
        region_code: 'mena',
        dish_name: 'Street Falafel Wrap',
        macro_accuracy_pct: 92,
        confidence_band_pct: 12,
        community_verified: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY)
      .send({
        region_code: 'apac',
        dish_name: 'Hainanese Chicken Rice',
        macro_accuracy_pct: 94,
        confidence_band_pct: 5,
        community_verified: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/regional-cuisine-graph/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, macro_accuracy_pct: 96.2 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/regional-cuisine-graph/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, macro_accuracy_pct: 97 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/regional-cuisine-graph/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/regional-cuisine-graph/${id}`)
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
      .get('/api/v2/prod/regional-cuisine-graph/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: regional_cuisine_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/regional-cuisine-graph')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
