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
  type F71SovereignPackRow,
  F71SovereignPackRepository,
} from '../../infra/sovereign/f71SovereignPackRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF71SovereignPackRouter } from '../../routes/v2/f71SovereignPackRoutes.js';

const TEST_SECRET =
  'test-batch15-f71-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111171';
const WRITE_KEY = 'sk_live_f71_write_key_001';

function createMockDbHarness() {
  const rows: F71SovereignPackRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f71-a',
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
        const row: F71SovereignPackRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          deployment_mode: String(params[2]),
          ollama_local_enabled: Boolean(params[3]),
          air_gapped_verified: Boolean(params[4]),
          docker_pull_count: Number(params[5]),
          paid_ent_sla_tier: Boolean(params[6]),
          pack_digest: String(params[7]),
          bundle_hmac: String(params[8]),
          status: String(params[9]),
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
      if (sql.includes('UPDATE public.rj_sparky_fitness_sovereign_packs_f71')) {
        const [
          id,
          tenantId,
          expectedVersion,
          dockerPullCount,
          paidEntSlaTier,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          boolean | null,
          string | null,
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
        if (dockerPullCount !== null) found.docker_pull_count = dockerPullCount;
        if (paidEntSlaTier !== null) found.paid_ent_sla_tier = paidEntSlaTier;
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
    '/api/v2/prod/sovereign-docker-helm',
    createF71SovereignPackRouter({
      repository: new F71SovereignPackRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F71 Self-Hosted Docker/Helm Sovereign Pack (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/sovereign-docker-helm/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F71');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/sovereign-docker-helm');
    expect(unauth.status).toBe(401);
  });

  it('rejects unverified air-gapped bundles (400 AIR_GAPPED_VERIFICATION_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY)
      .send({
        deployment_mode: 'helm_vpc',
        air_gapped_verified: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AIR_GAPPED_VERIFICATION_REQUIRED');
  });

  it('creates sovereign pack with HMAC-SHA256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      deployment_mode: 'helm_vpc',
      ollama_local_enabled: true,
      air_gapped_verified: true,
      docker_pull_count: 54_000,
      paid_ent_sla_tier: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f71-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.pack_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.bundle_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f71-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when docker_pull_count is below 50000', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY)
      .send({
        deployment_mode: 'docker_single',
        air_gapped_verified: true,
        docker_pull_count: 12_000,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY)
      .send({
        deployment_mode: 'air_gapped_bundle',
        air_gapped_verified: true,
        docker_pull_count: 55_000,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/sovereign-docker-helm/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, docker_pull_count: 60_000 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/sovereign-docker-helm/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, docker_pull_count: 51_000 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/sovereign-docker-helm/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/sovereign-docker-helm/${id}`)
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
      .get('/api/v2/prod/sovereign-docker-helm/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: sovereign_pack_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/sovereign-docker-helm')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
