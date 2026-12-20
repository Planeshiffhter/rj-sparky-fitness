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
  F36MultiRegionRepository,
  type F36RegionalShardRow,
} from '../../infra/multi-region/f36MultiRegionRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF36MultiRegionRouter } from '../../routes/v2/f36MultiRegionRoutes.js';

const TEST_SECRET =
  'test-batch8-f36-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111136';
const TENANT_B = '22222222-2222-4222-8222-222222222236';
const WRITE_KEY = 'sk_live_f36_write_key_001';

function createMockDbHarness() {
  const rows: F36RegionalShardRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f36-a',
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
          'FROM public.rj_sparky_fitness_regional_shard_directory_f36'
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
          'INSERT INTO public.rj_sparky_fitness_regional_shard_directory_f36'
        )
      ) {
        const now = new Date().toISOString();
        const row: F36RegionalShardRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          home_region: String(params[2]),
          replica_regions_json: JSON.parse(String(params[3])) as string[],
          geo_dns_target: String(params[4]),
          edge_ttfb_ms: Number(params[5]),
          replication_lag_ms: Number(params[6]),
          routing_digest: String(params[7]),
          status: String(params[8]),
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_regional_shard_directory_f36'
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
          'FROM public.rj_sparky_fitness_regional_shard_directory_f36'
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
          'UPDATE public.rj_sparky_fitness_regional_shard_directory_f36'
        ) &&
        sql.includes('version = $3')
      ) {
        const [id, tenantId, expectedVersion, ttfb, lag, status, checksum] =
          params as [
            string,
            string,
            number,
            number | null,
            number | null,
            string | null,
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
        if (ttfb !== null) target.edge_ttfb_ms = ttfb;
        if (lag !== null) target.replication_lag_ms = lag;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_regional_shard_directory_f36'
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
  const repo = new F36MultiRegionRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/multi-region',
    createF36MultiRegionRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F36 Active-Active Multi-Region Geo-Replication', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/multi-region/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F36');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/multi-region/shards')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        home_region: 'us-east-1',
        geo_dns_target: 'us-east.sparky.example',
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid payloads and unsupported regions with 400', async () => {
    const { app } = buildTestApp();
    const invalid = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .send({ home_region: '', geo_dns_target: '' });
    expect(invalid.status).toBe(400);

    const badRegion = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .send({
        home_region: 'mars-west-9',
        replica_regions: ['eu-central-1'],
        geo_dns_target: 'mars.sparky.example',
      });
    expect(badRegion.status).toBe(400);
    expect(badRegion.body.error.code).toBe('UNSUPPORTED_REGION');
  });

  it('creates regional shards idempotently with SHA-256 routing_digest and enforces 80ms TTFB SLA', async () => {
    const { app } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f36-1')
      .send({
        home_region: 'eu-central-1',
        replica_regions: ['us-east-1', 'ap-south-1'],
        geo_dns_target: 'eu-central.sparky.example',
        edge_ttfb_ms: 42,
        replication_lag_ms: 12,
      });
    expect(first.status).toBe(201);
    expect(first.body.sla_met).toBe(true);
    expect(first.body.item.routing_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(first.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f36-1')
      .send({
        home_region: 'eu-central-1',
        replica_regions: ['us-east-1', 'ap-south-1'],
        geo_dns_target: 'eu-central.sparky.example',
        edge_ttfb_ms: 42,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);

    const breach = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .send({
        home_region: 'ap-south-1',
        geo_dns_target: 'ap-south.sparky.example',
        edge_ttfb_ms: 125,
      });
    expect(breach.status).toBe(201);
    expect(breach.body.sla_met).toBe(false);
    expect(breach.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection soft deletes (404)', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY)
      .send({
        home_region: 'us-west-2',
        geo_dns_target: 'us-west.sparky.example',
        edge_ttfb_ms: 35,
      });
    const id = created.body.item.id;

    const updated = await request(app)
      .patch(`/api/v2/prod/multi-region/shards/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'failover', edge_ttfb_ms: 55 });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/multi-region/shards/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'active' });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/multi-region/shards/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const gone = await request(app)
      .get(`/api/v2/prod/multi-region/shards/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(gone.status).toBe(404);
  });

  it('enforces per-tenant rate limit (429), circuit breaker (503), and SSE stream', async () => {
    const { app, harness } = buildTestApp(2);
    const r1 = await request(app)
      .get('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY);
    expect(r1.status).toBe(200);
    const r2 = await request(app)
      .get('/api/v2/prod/multi-region/stream')
      .set('x-api-key', WRITE_KEY);
    expect(r2.status).toBe(200);
    expect(r2.text).toContain('event: multi_region_snapshot');
    const r3 = await request(app)
      .get('/api/v2/prod/multi-region/shards')
      .set('x-api-key', WRITE_KEY);
    expect(r3.status).toBe(429);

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
        .get('/api/v2/prod/multi-region/shards')
        .set('Authorization', `Bearer ${token}`);
      expect(deg.status).toBe(200);
      expect(deg.body.degraded_fallback_used).toBe(true);
    }
    const open = await request(cbApp)
      .get('/api/v2/prod/multi-region/shards')
      .set('Authorization', `Bearer ${token}`);
    expect(open.status).toBe(503);
    expect(open.body.error.code).toBe('CIRCUIT_OPEN');
    expect(harness).toBeDefined();
  });
});
