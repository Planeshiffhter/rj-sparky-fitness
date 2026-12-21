import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF55OfflineSqliteRouter } from '../../routes/v2/f55OfflineSqliteRoutes.js';
import {
  type F55CrdtMergeStrategy,
  F55OfflineSqliteRepository,
  type F55OfflineSqliteSyncRow,
} from '../../sync/sqlite/f55OfflineSqliteRepository.js';

const TEST_SECRET =
  'test-batch11-f55-secret-with-high-entropy-64-chars-0123456789abc';
const TENANT_A = '11111111-1111-4111-8111-111111111155';
const TENANT_B = '22222222-2222-4222-8222-222222222255';
const WRITE_KEY = 'sk_live_f55_write_key_001';

function createMockDbHarness() {
  const rows: F55OfflineSqliteSyncRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f55-a',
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
          'FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55'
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
          'INSERT INTO public.rj_sparky_fitness_offline_sqlite_syncs_f55'
        )
      ) {
        const now = new Date().toISOString();
        const row: F55OfflineSqliteSyncRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          device_label: String(params[2]),
          device_cache_encrypted: Boolean(params[3]),
          crdt_merge_strategy: String(params[4]) as F55CrdtMergeStrategy,
          merged_set_count: Number(params[5]),
          lost_sets_count: Number(params[6]),
          delta_checksum: String(params[7]),
          sync_hmac: String(params[8]),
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55'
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
          'FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55'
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
          'UPDATE public.rj_sparky_fitness_offline_sqlite_syncs_f55'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          deviceLabel,
          deviceCacheEncrypted,
          crdtMergeStrategy,
          mergedSetCount,
          lostSetsCount,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          boolean | null,
          F55CrdtMergeStrategy | null,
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
        if (deviceLabel !== null) target.device_label = deviceLabel;
        if (deviceCacheEncrypted !== null)
          target.device_cache_encrypted = deviceCacheEncrypted;
        if (crdtMergeStrategy !== null)
          target.crdt_merge_strategy = crdtMergeStrategy;
        if (mergedSetCount !== null) target.merged_set_count = mergedSetCount;
        if (lostSetsCount !== null) target.lost_sets_count = lostSetsCount;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_offline_sqlite_syncs_f55'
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
  const repo = new F55OfflineSqliteRepository(
    harness.clientFactory,
    TEST_SECRET
  );
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/offline-sqlite-syncs',
    createF55OfflineSqliteRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F55 Offline-First PWA & Local SQLite Sync', () => {
  it('returns 200 on healthz with Cache-Control: no-store and rejects unauthenticated requests with 401', async () => {
    const { app } = buildTestApp();
    const healthRes = await request(app).get(
      '/api/v2/prod/offline-sqlite-syncs/healthz'
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['cache-control']).toBe('no-store');
    expect(healthRes.body.feature).toBe('R14-F55');
    expect(healthRes.body.schema).toBe('sync.offline_sqlite.v1');
    expect(healthRes.body.sla_target).toBe('0 lost sets on CRDT merge');

    const unauth = await request(app)
      .get('/api/v2/prod/offline-sqlite-syncs')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
  });

  it('rejects device_cache_encrypted=false with 400 UNENCRYPTED_CACHE_REJECTED', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_label: 'pixel-9-offline',
        device_cache_encrypted: false,
        crdt_merge_strategy: 'or_set_crdt',
        local_set_ids: ['set-1'],
        remote_set_ids: ['set-2'],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNENCRYPTED_CACHE_REJECTED');
    expect(res.body.error.device_label).toBe('pixel-9-offline');
  });

  it('creates sync with deterministic CRDT set union, 0 lost sets SLA, SHA-256 delta_checksum, HMAC-SHA256 sync_hmac, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const mergedSetIds = ['set-1', 'set-2', 'set-3', 'set-4'];
    const expectedChecksum = computeSha256Hex({
      tenantId: TENANT_A,
      deviceLabel: 'iphone-16-pwa',
      deviceCacheEncrypted: true,
      crdtMergeStrategy: 'or_set_crdt',
      mergedSetIds,
      mergedSetCount: 4,
      lostSetsCount: 0,
    });
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(`${TENANT_A}:iphone-16-pwa:${expectedChecksum}:4:0`)
      .digest('hex');

    const createRes = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f55-sync-ok')
      .send({
        device_label: 'iphone-16-pwa',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'or_set_crdt',
        local_set_ids: ['set-3', 'set-1', 'set-2'],
        remote_set_ids: ['set-2', 'set-4'],
        lost_sets_count: 0,
        payload_json: { pwa_version: '2.4.0' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('synced');
    expect(createRes.body.item.merged_set_count).toBe(4);
    expect(createRes.body.item.lost_sets_count).toBe(0);
    expect(createRes.body.merged_set_ids).toEqual(mergedSetIds);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.delta_checksum).toBe(expectedChecksum);
    expect(createRes.body.item.sync_hmac).toBe(expectedHmac);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.offline_first_pwa_sqlite_sync.v1'
    );
    expect(createRes.body.event.source).toBe(
      '/api/v2/prod/offline-sqlite-syncs'
    );

    const breachRes = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_label: 'ipad-mini-pwa',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'set_lww_crdt',
        local_set_ids: ['set-a'],
        remote_set_ids: ['set-b'],
        lost_sets_count: 1,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('replays identical response for duplicate Idempotency-Key', async () => {
    const { app } = buildTestApp();
    const firstRes = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f55-replay-1')
      .send({
        device_label: 'macbook-pwa',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'or_set_crdt',
        local_set_ids: ['s1', 's2'],
        remote_set_ids: ['s2', 's3'],
      });
    expect(firstRes.status).toBe(201);
    expect(firstRes.body.idempotent_replay).toBe(false);

    const replayRes = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f55-replay-1')
      .send({
        device_label: 'macbook-pwa',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'or_set_crdt',
        local_set_ids: ['s1', 's2'],
        remote_set_ids: ['s2', 's3'],
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(firstRes.body.item.id);
  });

  it('enforces optimistic locking conflict (409) on PATCH with stale expected_version', async () => {
    const { app } = buildTestApp();
    const bearer = signHmacToken(
      {
        sub: TENANT_A,
        tenantId: TENANT_A,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      TEST_SECRET
    );

    const created = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        device_label: 'pixel-watch-sync',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'set_lww_crdt',
        local_set_ids: ['w1'],
        remote_set_ids: ['w2'],
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/offline-sqlite-syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'conflict_resolved' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('conflict_resolved');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/offline-sqlite-syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'synced' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft-delete non-resurrection (404) on GET and repeated DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_label: 'tablet-pwa',
        device_cache_encrypted: true,
        crdt_merge_strategy: 'or_set_crdt',
        local_set_ids: ['t1'],
        remote_set_ids: ['t2'],
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/offline-sqlite-syncs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/offline-sqlite-syncs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/offline-sqlite-syncs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('enforces degraded fallback, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/offline-sqlite-syncs')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });

  it('streams SSE snapshot and done events on GET /stream', async () => {
    const { app } = buildTestApp();
    const sseRes = await request(app)
      .get('/api/v2/prod/offline-sqlite-syncs/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: offline_sqlite_syncs.snapshot');
    expect(sseRes.text).toContain('event: offline_sqlite_syncs.done');
  });
});
