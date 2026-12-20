import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F77BenchmarkStatus,
  type F77PopulationBenchmarkRow,
  F77PopulationBenchmarkRepository,
} from '../../analytics/benchmarks/f77PopulationBenchmarkRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF77PopulationBenchmarkRouter } from '../../routes/v2/f77PopulationBenchmarkRoutes.js';

const TEST_SECRET =
  'test-batch16-f77-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111177';
const WRITE_KEY = 'sk_live_f77_write_key_001';

function createMockDbHarness() {
  const rows: F77PopulationBenchmarkRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f77-a',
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
        const row: F77PopulationBenchmarkRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          cohort_segment: String(params[2]),
          epsilon_dp_budget: Number(params[3]),
          opt_in_verified: Boolean(params[4]),
          active_ent_contracts_count: Number(params[5]),
          benchmark_metric_value: Number(params[6]),
          benchmark_digest: String(params[7]),
          dp_proof_hmac: String(params[8]),
          status: String(params[9]) as F77BenchmarkStatus,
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
          'UPDATE public.rj_sparky_fitness_population_benchmarks_f77'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          activeEntContractsCount,
          benchmarkMetricValue,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          F77BenchmarkStatus | null,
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
        if (activeEntContractsCount !== null) {
          found.active_ent_contracts_count = activeEntContractsCount;
        }
        if (benchmarkMetricValue !== null) {
          found.benchmark_metric_value = benchmarkMetricValue;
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
    '/api/v2/prod/population-benchmarks',
    createF77PopulationBenchmarkRouter({
      repository: new F77PopulationBenchmarkRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F77 Anonymized Population Wellness Benchmark API (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/population-benchmarks/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F77');
    expect(health.body.sla_target).toBe('>= 10 Ent API contracts');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/population-benchmarks');
    expect(unauth.status).toBe(401);
  });

  it('rejects requests without verified opt-in consent (403 OPT_IN_CONSENT_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .send({
        cohort_segment: 'active-adults-30-45',
        epsilon_dp_budget: 0.4,
        opt_in_verified: false,
        active_ent_contracts_count: 12,
        benchmark_metric_value: 78.4,
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OPT_IN_CONSENT_REQUIRED');
  });

  it('rejects requests exceeding DP epsilon budget (400 DP_BUDGET_EXCEEDED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .send({
        cohort_segment: 'endurance-runners',
        epsilon_dp_budget: 1.5,
        opt_in_verified: true,
        active_ent_contracts_count: 14,
        benchmark_metric_value: 82.1,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DP_BUDGET_EXCEEDED');
  });

  it('creates benchmark with HMAC + SHA-256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      cohort_segment: 'enterprise-wellness-q4',
      epsilon_dp_budget: 0.8,
      opt_in_verified: true,
      active_ent_contracts_count: 12,
      benchmark_metric_value: 84.6,
    };

    const created = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f77-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('published');
    expect(created.body.item.benchmark_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.dp_proof_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.population_wellness_benchmark.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f77-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when active_ent_contracts_count is below 10', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .send({
        cohort_segment: 'pilot-cohort',
        epsilon_dp_budget: 0.5,
        opt_in_verified: true,
        active_ent_contracts_count: 6,
        benchmark_metric_value: 71.2,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY)
      .send({
        cohort_segment: 'sleep-recovery-cohort',
        epsilon_dp_budget: 0.75,
        opt_in_verified: true,
        active_ent_contracts_count: 15,
        benchmark_metric_value: 79.9,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/population-benchmarks/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, active_ent_contracts_count: 18 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/population-benchmarks/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, active_ent_contracts_count: 11 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/population-benchmarks/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/population-benchmarks/${id}`)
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
      .get('/api/v2/prod/population-benchmarks/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: population_benchmark_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/population-benchmarks')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
