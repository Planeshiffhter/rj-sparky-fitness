import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F39DesktopSyncSessionRow,
  F39StandaloneDesktopRepository,
} from '../../apps/desktop/f39StandaloneDesktopRepository.js';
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
import { createF39StandaloneDesktopRouter } from '../../routes/v2/f39StandaloneDesktopRoutes.js';

const TEST_SECRET =
  'test-batch7-f39-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111139';
const TENANT_B = '22222222-2222-4222-8222-222222222239';
const WRITE_KEY = 'sk_live_f39_write_key_001';
const RAW_DEVICE_ID = 'hw-serial-secret-tauri-f39-macbook-9988';

function createMockDbHarness() {
  const rows: F39DesktopSyncSessionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f39-a',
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
          'FROM public.rj_sparky_fitness_desktop_sync_sessions_f39'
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
          'INSERT INTO public.rj_sparky_fitness_desktop_sync_sessions_f39'
        )
      ) {
        const now = new Date().toISOString();
        const row: F39DesktopSyncSessionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          device_fingerprint_sha256: String(params[2]),
          os_platform: String(
            params[3]
          ) as F39DesktopSyncSessionRow['os_platform'],
          airgapped_mode: Boolean(params[4]),
          pending_deltas: Number(params[5]),
          sync_latency_ms: Number(params[6]),
          vault_cipher: String(params[7]),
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
          'FROM public.rj_sparky_fitness_desktop_sync_sessions_f39'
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
          'FROM public.rj_sparky_fitness_desktop_sync_sessions_f39'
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
          'UPDATE public.rj_sparky_fitness_desktop_sync_sessions_f39'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          osPlatform,
          airgappedMode,
          pendingDeltas,
          syncLatencyMs,
          vaultCipher,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          F39DesktopSyncSessionRow['os_platform'] | null,
          boolean | null,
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
        if (osPlatform !== null) target.os_platform = osPlatform;
        if (airgappedMode !== null) target.airgapped_mode = airgappedMode;
        if (pendingDeltas !== null) target.pending_deltas = pendingDeltas;
        if (syncLatencyMs !== null) target.sync_latency_ms = syncLatencyMs;
        if (vaultCipher !== null) target.vault_cipher = vaultCipher;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_desktop_sync_sessions_f39'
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
  const repo = new F39StandaloneDesktopRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/standalone-desktop',
    createF39StandaloneDesktopRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F39 Standalone Desktop Application', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get(
      '/api/v2/prod/standalone-desktop/healthz'
    );
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      feature: 'R14-F39',
      status: 'ok',
      degraded: false,
      schema: 'apps.desktop.tauri.v1',
      sla_target: '< 250ms delta sync',
    });
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/standalone-desktop/sessions')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        device_identifier: RAW_DEVICE_ID,
        os_platform: 'macos',
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid desktop session payloads with 400 Zod validation errors', async () => {
    const { app } = buildTestApp();
    const badPlatform = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: RAW_DEVICE_ID,
        os_platform: 'freebsd',
      });
    expect(badPlatform.status).toBe(400);
    expect(badPlatform.body.error.code).toBe('VALIDATION_ERROR');

    const badLatency = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: RAW_DEVICE_ID,
        os_platform: 'linux',
        sync_latency_ms: -5,
      });
    expect(badLatency.status).toBe(400);
    expect(badLatency.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates session with hashed device_fingerprint_sha256, idempotency replay 200, and CloudEvents 1.0', async () => {
    const { app, harness } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f39-1')
      .send({
        device_identifier: RAW_DEVICE_ID,
        os_platform: 'macos',
        airgapped_mode: false,
        pending_deltas: 0,
        sync_latency_ms: 85,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('synced');
    expect(createRes.body.item.vault_cipher).toBe('sqlcipher-aes-256');
    expect(createRes.body.item.device_fingerprint_sha256).toBe(
      computeSha256Hex(RAW_DEVICE_ID)
    );
    expect(JSON.stringify(createRes.body)).not.toContain(RAW_DEVICE_ID);
    expect(JSON.stringify(harness.rows)).not.toContain(RAW_DEVICE_ID);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.standalone_desktop_application.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/standalone-desktop');

    const replayRes = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f39-1')
      .send({
        device_identifier: RAW_DEVICE_ID,
        os_platform: 'macos',
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('derives airgapped status when airgapped_mode is true and sla_breach when sync_latency_ms >= 250', async () => {
    const { app } = buildTestApp();

    const airgappedRes = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: 'airgap-workstation-1',
        os_platform: 'linux',
        airgapped_mode: true,
        pending_deltas: 4,
        sync_latency_ms: 140,
      });
    expect(airgappedRes.status).toBe(201);
    expect(airgappedRes.body.item.status).toBe('airgapped');
    expect(airgappedRes.body.sla_met).toBe(true);

    const breachRes = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: 'slow-desktop-win-1',
        os_platform: 'windows',
        airgapped_mode: true,
        pending_deltas: 2,
        sync_latency_ms: 250,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking with 200 on matching version and 409 on stale version', async () => {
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
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        device_identifier: 'desktop-patch-device-1',
        os_platform: 'windows',
        pending_deltas: 5,
        sync_latency_ms: 110,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/standalone-desktop/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        pending_deltas: 0,
        status: 'synced',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.pending_deltas).toBe(0);
    expect(patchOk.body.item.status).toBe('synced');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/standalone-desktop/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'airgapped' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft-delete non-resurrection returning 404 on subsequent GET and DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: 'desktop-del-device-1',
        os_platform: 'linux',
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/standalone-desktop/sessions/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body).toEqual({ deleted: true, id });

    const afterDelGet = await request(app)
      .get(`/api/v2/prod/standalone-desktop/sessions/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelGet.status).toBe(404);

    const afterDelDelete = await request(app)
      .delete(`/api/v2/prod/standalone-desktop/sessions/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelDelete.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, 503 circuit breaker, and SSE /stream', async () => {
    const { app, harness, resilience } = buildTestApp(3);

    await request(app)
      .post('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_identifier: 'desktop-sse-device-1',
        os_platform: 'macos',
        sync_latency_ms: 90,
      });

    const sseRes = await request(app)
      .get('/api/v2/prod/standalone-desktop/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: desktop.session.sync');
    expect(sseRes.text).toContain('event: desktop.session.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/standalone-desktop/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
