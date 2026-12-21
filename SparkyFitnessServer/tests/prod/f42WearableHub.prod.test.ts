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
import { createF42WearableHubRouter } from '../../routes/v2/f42WearableHubRoutes.js';
import {
  F42WearableHubRepository,
  type F42WearableHubSyncRow,
} from '../../wearables/hub/f42WearableHubRepository.js';

const TEST_SECRET =
  'test-batch8-f42-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111142';
const TENANT_B = '22222222-2222-4222-8222-222222222242';
const WRITE_KEY = 'sk_live_f42_write_key_001';

function createMockDbHarness() {
  const rows: F42WearableHubSyncRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f42-a',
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
        sql.includes('FROM public.rj_sparky_fitness_wearable_hub_syncs_f42') &&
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
          'INSERT INTO public.rj_sparky_fitness_wearable_hub_syncs_f42'
        )
      ) {
        const now = new Date().toISOString();
        const row: F42WearableHubSyncRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          provider: String(params[2]),
          oauth_token_sha256: String(params[3]),
          records_ingested: Number(params[4]),
          sync_uptime_bps: Number(params[5]),
          webhook_hmac: String(params[6]),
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
        sql.includes('FROM public.rj_sparky_fitness_wearable_hub_syncs_f42') &&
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
        sql.includes('FROM public.rj_sparky_fitness_wearable_hub_syncs_f42') &&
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
          'UPDATE public.rj_sparky_fitness_wearable_hub_syncs_f42'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          status,
          recordsIngested,
          syncUptimeBps,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          number | null,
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
        if (status !== null) target.status = status;
        if (recordsIngested !== null) target.records_ingested = recordsIngested;
        if (syncUptimeBps !== null) target.sync_uptime_bps = syncUptimeBps;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_wearable_hub_syncs_f42'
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
  const repo = new F42WearableHubRepository(harness.clientFactory, TEST_SECRET);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/wearable-hub',
    createF42WearableHubRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F42 Unified Multi-Wearable Telemetry Hub', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/wearable-hub/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F42');
    expect(res.body.schema).toBe('wearables.hub.v1');
    expect(res.body.sla_target).toBe('> 99.2% sync uptime');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/wearable-hub/syncs')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        provider: 'garmin',
        oauth_token: 'tok_raw_secret_spoof_001',
        records_ingested: 42,
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid Zod payloads with 400 VALIDATION_ERROR', async () => {
    const { app } = buildTestApp();
    const badPayload = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({ provider: '', oauth_token: '', sync_uptime_bps: 12000 });
    expect(badPayload.status).toBe(400);
    expect(badPayload.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects unsupported wearable providers with 400 UNSUPPORTED_PROVIDER', async () => {
    const { app } = buildTestApp();
    const unsupported = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        provider: 'unknown_band',
        oauth_token: 'tok_raw_secret_unknown_001',
        records_ingested: 10,
      });
    expect(unsupported.status).toBe(400);
    expect(unsupported.body.error.code).toBe('UNSUPPORTED_PROVIDER');
    expect(unsupported.body.error.provider).toBe('unknown_band');
  });

  it('creates sync with idempotent replay, SHA-256 oauth_token_sha256, HMAC-SHA256 webhook_hmac, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const rawToken = 'oauth_garmin_super_secret_token_987654';
    const expectedTokenHash = computeSha256Hex(rawToken);
    const expectedWebhookHmac = createHmac('sha256', TEST_SECRET)
      .update(`${TENANT_A}:garmin:${expectedTokenHash}:128`)
      .digest('hex');

    const createRes = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f42-1')
      .send({
        provider: 'garmin',
        oauth_token: rawToken,
        records_ingested: 128,
        sync_uptime_bps: 9950,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('synced');
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.oauth_token_sha256).toBe(expectedTokenHash);
    expect(JSON.stringify(createRes.body)).not.toContain(rawToken);
    expect(createRes.body.item.webhook_hmac).toBe(expectedWebhookHmac);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.unified_multi_wearable_telemetry_hub.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/wearable-hub');

    const replayRes = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f42-1')
      .send({
        provider: 'garmin',
        oauth_token: rawToken,
        records_ingested: 128,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('marks syncs below 9920 bps uptime SLA as sla_breach', async () => {
    const { app } = buildTestApp();
    const breachRes = await request(app)
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        provider: 'oura',
        oauth_token: 'oauth_oura_token_breach_001',
        records_ingested: 15,
        sync_uptime_bps: 9850,
      });

    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking (200/409) on PATCH and soft-delete non-resurrection (404) on DELETE', async () => {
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
      .post('/api/v2/prod/wearable-hub/syncs')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        provider: 'whoop',
        oauth_token: 'oauth_whoop_token_lock_001',
        records_ingested: 64,
        sync_uptime_bps: 9940,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/wearable-hub/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'paused' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('paused');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/wearable-hub/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'synced' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');

    const delOk = await request(app)
      .delete(`/api/v2/prod/wearable-hub/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/wearable-hub/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/wearable-hub/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on /stream and enforces degraded fallback, 503 circuit breaker, and isolated 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/wearable-hub/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: wearable_hub.snapshot');
    expect(sseRes.text).toContain('event: wearable_hub.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/wearable-hub/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
