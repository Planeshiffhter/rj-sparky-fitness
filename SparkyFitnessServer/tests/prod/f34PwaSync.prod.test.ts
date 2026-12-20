import { randomUUID } from 'node:crypto';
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
import {
  type F34MobileSyncCursorRow,
  F34PwaSyncRepository,
} from '../../mobile/pwa/f34PwaSyncRepository.js';
import { createF34PwaSyncRouter } from '../../routes/v2/f34PwaSyncRoutes.js';

const TEST_SECRET =
  'test-batch7-f34-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111134';
const TENANT_B = '22222222-2222-4222-8222-222222222234';
const WRITE_KEY = 'sk_live_f34_write_key_001';
const RAW_PUSH_ENDPOINT =
  'https://fcm.googleapis.com/fcm/send/secret-device-token-f34-xyz';

function createMockDbHarness() {
  const rows: F34MobileSyncCursorRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f34-a',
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
        sql.includes('FROM public.rj_sparky_fitness_mobile_sync_cursors_f34') &&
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
          'INSERT INTO public.rj_sparky_fitness_mobile_sync_cursors_f34'
        )
      ) {
        const now = new Date().toISOString();
        const row: F34MobileSyncCursorRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          device_key: String(params[2]),
          cursor_token: String(params[3]),
          pending_mutations: Number(params[4]),
          lighthouse_pwa_score: Number(params[5]),
          push_endpoint_sha256: String(params[6]),
          status: String(params[7]),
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes('FROM public.rj_sparky_fitness_mobile_sync_cursors_f34') &&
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
        sql.includes('FROM public.rj_sparky_fitness_mobile_sync_cursors_f34') &&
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
          'UPDATE public.rj_sparky_fitness_mobile_sync_cursors_f34'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          cursorToken,
          pendingMutations,
          lighthouseScore,
          pushEndpointSha256,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          number | null,
          string | null,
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
        if (cursorToken !== null) target.cursor_token = cursorToken;
        if (pendingMutations !== null)
          target.pending_mutations = pendingMutations;
        if (lighthouseScore !== null)
          target.lighthouse_pwa_score = lighthouseScore;
        if (pushEndpointSha256 !== null)
          target.push_endpoint_sha256 = pushEndpointSha256;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_mobile_sync_cursors_f34'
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
    rows,
    authDb,
    clientFactory,
    triggerNextFailure: () => {
      failNextQuery = true;
    },
  };
}

function buildTestApp(maxTokens = 100) {
  const harness = createMockDbHarness();
  const repo = new F34PwaSyncRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/pwa-sync',
    createF34PwaSyncRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F34 Offline-First Responsive PWA & Push Alerts', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/pwa-sync/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F34');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/pwa-sync/cursors')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        device_key: 'ios-safari-1',
        cursor_token: 'cur_001',
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid cursor payloads with 400 Zod validation errors', async () => {
    const { app } = buildTestApp();
    const badEndpoint = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_key: 'ios-safari-1',
        cursor_token: 'cur_001',
        push_endpoint: 'not-a-valid-url',
      });
    expect(badEndpoint.status).toBe(400);
    expect(badEndpoint.body.error.code).toBe('VALIDATION_ERROR');

    const badScore = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_key: 'ios-safari-1',
        cursor_token: 'cur_001',
        lighthouse_pwa_score: 150,
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    expect(badScore.status).toBe(400);
    expect(badScore.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates cursor with hashed push_endpoint_sha256, Lighthouse >= 95 SLA, idempotency replay 200, and CloudEvents 1.0', async () => {
    const { app, harness } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f34-1')
      .send({
        device_key: 'pixel-9-chrome',
        cursor_token: 'cur_seq_00042',
        pending_mutations: 0,
        lighthouse_pwa_score: 98,
        push_endpoint: RAW_PUSH_ENDPOINT,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('synced');
    expect(createRes.body.item.push_endpoint_sha256).toBe(
      computeSha256Hex(RAW_PUSH_ENDPOINT)
    );
    expect(JSON.stringify(createRes.body)).not.toContain(RAW_PUSH_ENDPOINT);
    expect(JSON.stringify(harness.rows)).not.toContain(RAW_PUSH_ENDPOINT);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f34-1')
      .send({
        device_key: 'pixel-9-chrome',
        cursor_token: 'cur_seq_00042',
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
  });

  it('derives offline_queued when pending_mutations > 0 and sla_breach when Lighthouse < 95', async () => {
    const { app } = buildTestApp();

    const queuedRes = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_key: 'ipad-pwa-1',
        cursor_token: 'cur_queued_1',
        pending_mutations: 3,
        lighthouse_pwa_score: 95,
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    expect(queuedRes.status).toBe(201);
    expect(queuedRes.body.item.status).toBe('offline_queued');
    expect(queuedRes.body.sla_met).toBe(true);

    const breachRes = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_key: 'legacy-browser-1',
        cursor_token: 'cur_breach_1',
        pending_mutations: 2,
        lighthouse_pwa_score: 89,
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('lists and retrieves cursors with 200 and returns 404 for unknown ID', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_key: 'mac-safari-1',
        cursor_token: 'cur_list_1',
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    const id = created.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const getRes = await request(app)
      .get(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);
    expect(getRes.body.sla_met).toBe(true);

    const missingRes = await request(app)
      .get(`/api/v2/prod/pwa-sync/cursors/${randomUUID()}`)
      .set('x-api-key', WRITE_KEY);
    expect(missingRes.status).toBe(404);
  });

  it('enforces optimistic locking (409), soft delete non-resurrection (404), and SSE streaming', async () => {
    const { app } = buildTestApp();
    const bearer = signHmacToken(
      {
        sub: TENANT_A,
        tenantId: TENANT_A,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      TEST_SECRET
    );

    const created = await request(app)
      .post('/api/v2/prod/pwa-sync/cursors')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        device_key: 'iphone-16-pwa',
        cursor_token: 'cur_sse_1',
        pending_mutations: 4,
        lighthouse_pwa_score: 97,
        push_endpoint: RAW_PUSH_ENDPOINT,
      });
    const id = created.body.item.id as string;

    const sseRes = await request(app)
      .get(`/api/v2/prod/pwa-sync/cursors/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: pwa.cursor.synced');
    expect(sseRes.text).toContain('event: pwa.cursor.done');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        pending_mutations: 0,
        status: 'synced',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('synced');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'offline_queued' });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDelGet = await request(app)
      .get(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDelGet.status).toBe(404);

    const afterDelDelete = await request(app)
      .delete(`/api/v2/prod/pwa-sync/cursors/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDelDelete.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/pwa-sync/cursors')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
