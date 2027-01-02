import {
  databaseSuite,
  useFeatureTenants,
  featureGuards,
  setCapacity,
  tenantA as TENANT_A,
  tenantB as TENANT_B,
  persistedCount,
} from './helpers/featurePostgres.js';
import express from 'express';
import { expect, it } from 'vitest';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../middleware/prodAuthGuard.js';
import { computeHmacSha256Hex } from '../core/prod/batch1Runtime.js';
import {
  createF03WearableSyncRouter,
  captureWearableBody,
} from '../routes/v2/f03WearableSyncRoutes.js';
const TEST_SIGNING_SECRET = 'sparky-r14-f03-test-signing-secret-2026';
const READONLY_API_KEY = 'sf_ro_wearable_test_key_0001';
function createAuthDbExecutor(): AuthDbExecutor {
  const readOnlyHash = sha256Hex(READONLY_API_KEY);
  return {
    query: async (_sql: string, params?: unknown[]) => {
      const keyHash = String(params?.[0] ?? '');
      if (keyHash === readOnlyHash) {
        return {
          rows: [
            {
              id: 'key-ro-1',
              reference_id: TENANT_A,
              permissions: JSON.stringify({ readOnly: true }),
              enabled: true,
              expires_at: null,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
}

function makeToken(
  tenantId: string,
  roles: ProdRole[] = ['member'],
  sub: string = tenantId
): string {
  return signHmacToken(
    {
      sub,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

function buildTestApp() {
  const app = express();
  app.use(express.json({ verify: captureWearableBody }));
  const authDbExecutor = createAuthDbExecutor();
  app.use(
    [
      '/api/v2/wearable-sync',
      '/api/v2/rj_sparky_fitness/apple-health-garmin-wearable-sync',
    ],
    ...featureGuards('f03', TEST_SIGNING_SECRET, authDbExecutor),
    createF03WearableSyncRouter({
      signingSecret: TEST_SIGNING_SECRET,
      authDbExecutor,
    })
  );
  return { app };
}
databaseSuite('R14-F03 Wearable Sync Production Backend', () => {
  useFeatureTenants();
  it('deduplicates overlapping samples, refuses stale cursors and blocks a disconnected device', async () => {
    const { app } = buildTestApp(),
      base = '/api/v2/wearable-sync';
    const device = { provider: 'oura', device_id: 'ring-1' };
    const auth = 'Bearer ' + makeToken(TENANT_A);
    const sync = (
      sync_cursor: string,
      previous_cursor: string | null,
      ids: string[]
    ) => {
      const data = {
        ...device,
        sync_cursor,
        previous_cursor,
        records_ingested: ids.length,
        samples: ids.map((sample_id) => ({
          sample_id,
          metric: 'steps',
          value: 8,
          observed_at: '2026-11-30T12:00:00Z',
        })),
      };
      return request(app)
        .post(base + '/sync')
        .set('Authorization', auth)
        .set(
          'x-webhook-signature',
          computeHmacSha256Hex(
            TENANT_A + '\n' + JSON.stringify(data),
            TEST_SIGNING_SECRET
          )
        )
        .send(data);
    };
    const cursor = (tenant: string) =>
      request(app)
        .get(base + '/devices/cursor')
        .query(device)
        .set('Authorization', 'Bearer ' + makeToken(tenant))
        .expect(200);
    expect(
      (await sync('a', null, ['one', 'one'])).body.job.records_ingested
    ).toBe(1);
    await sync('b', 'wrong', ['two']).expect(409);
    expect(
      (await sync('b', 'a', ['one', 'two'])).body.job.records_ingested
    ).toBe(1);
    expect((await cursor(TENANT_A)).body.sync_cursor).toBe('b');
    expect((await cursor(TENANT_B)).body.sync_cursor).toBeNull();
    await request(app)
      .post(base + '/devices/disconnect')
      .set('Authorization', auth)
      .send(device)
      .expect(204);
    expect((await cursor(TENANT_A)).body.sync_cursor).toBeNull();
    await sync('c', null, ['three']).expect(403);
    expect(
      (
        await request(app)
          .get(base + '/jobs')
          .set('Authorization', auth)
      ).body.jobs
    ).toEqual([]);
  });
  it('replays signed cursors per device and rejects changed contents without an explicit key', async () => {
    const { app } = buildTestApp();
    const send = (device_id: string, records_ingested = 2) => {
      const input = {
        provider: 'garmin',
        device_id,
        sync_cursor: 'entry-1',
        records_ingested,
      };
      return request(app)
        .post('/api/v2/wearable-sync/sync')
        .set('Authorization', 'Bearer ' + makeToken(TENANT_A))
        .set(
          'x-webhook-signature',
          computeHmacSha256Hex(
            TENANT_A + '\n' + JSON.stringify(input),
            TEST_SIGNING_SECRET
          )
        )
        .send(input);
    };
    const a = await send('watch');
    expect(a.status).toBe(201);
    expect(a.body.job.device_id).toBe('watch');
    const replay = await send('watch');
    expect(replay.status).toBe(200);
    expect(replay.body.job.id).toBe(a.body.job.id);
    expect((await send('watch', 4)).status).toBe(409);
    const b = await send('band');
    expect(b.status).toBe(201);
    expect(b.body.job.id).not.toBe(a.body.job.id);
  });
  it('returns one creation, a matching concurrent replay and a conflict on a changed request', async () => {
    const { app } = buildTestApp();
    const data = {
      provider: 'oura',
      sync_cursor: 'first',
      records_ingested: 2,
    };
    const send = (input: typeof data) =>
      request(app)
        .post('/api/v2/wearable-sync/sync')
        .set('Authorization', 'Bearer ' + makeToken(TENANT_A))
        .set(
          'x-webhook-signature',
          computeHmacSha256Hex(
            TENANT_A + '\n' + JSON.stringify(input),
            TEST_SIGNING_SECRET
          )
        )
        .set('Idempotency-Key', 'race')
        .send(input);
    const [a, b] = await Promise.all([send(data), send(data)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.job.id).toBe(b.body.job.id);
    expect((await send({ ...data, records_ingested: 3 })).status).toBe(409);
  });
  it('rejects unsigned or modified callbacks and member changes to degraded mode', async () => {
    const { app } = buildTestApp();
    const path = '/api/v2/wearable-sync';
    const auth = 'Bearer ' + makeToken(TENANT_A);
    const data = { provider: 'garmin', sync_cursor: 'v1', records_ingested: 3 };
    await request(app)
      .post(path)
      .set('Authorization', auth)
      .send(data)
      .expect(401);
    await request(app)
      .post(path)
      .set('Authorization', auth)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A + '\n' + JSON.stringify(data),
          TEST_SIGNING_SECRET
        )
      )
      .send({ ...data, records_ingested: 5 })
      .expect(401);
    await request(app)
      .post(path + '/degraded-mode')
      .set('Authorization', auth)
      .send({ degraded: true })
      .expect(403);
    expect(await persistedCount('r14_f03_wearable_sync_jobs')).toBe(0);
  });
  it('returns 401 when credentials are missing or spoofed role headers are sent', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const missingAuth = await request(app).get('/api/v2/wearable-sync');
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRoles = await request(app)
      .get('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedRoles.status).toBe(401);
    expect(spoofedRoles.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 INVALID_WEBHOOK_SIGNATURE for an invalid HMAC-SHA256 webhook signature', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const res = await request(app)
      .post('/api/v2/wearable-sync/sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'apple_health',
        sync_cursor: 'cursor-bad-sig-001',
        records_ingested: 42,
        webhook_signature: 'deadbeef000000000000000000000000',
      });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');
  });

  it('returns 403 on tenant header mismatch and read-only API key writes', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const mismatch = await request(app)
      .get('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-tenant-id', TENANT_B);
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');

    const readOnlyWrite = await request(app)
      .post('/api/v2/wearable-sync')
      .set('x-api-key', READONLY_API_KEY)
      .send({
        provider: 'garmin',
        sync_cursor: 'cursor-ro-001',
        records_ingested: 10,
      });
    expect(readOnlyWrite.status).toBe(403);
    expect(readOnlyWrite.body.error.code).toBe('FORBIDDEN_ROLE');
  });

  it('returns 400 on Zod validation failures', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const invalidProvider = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'unknown_band',
              sync_cursor: 'cursor-001',
              records_ingested: 5,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'unknown_band',
        sync_cursor: 'cursor-001',
        records_ingested: 5,
      });
    expect(invalidProvider.status).toBe(400);
    expect(invalidProvider.body.error.code).toBe('VALIDATION_ERROR');

    const negativeRecords = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'oura',
              sync_cursor: 'cursor-002',
              records_ingested: -3,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'oura',
        sync_cursor: 'cursor-002',
        records_ingested: -3,
      });
    expect(negativeRecords.status).toBe(400);
    expect(negativeRecords.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates a sync job with valid HMAC signature, deduplicates by Idempotency-Key, emits CloudEvents 1.0, and executes real SQL', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const payload = {
      provider: 'garmin' as const,
      sync_cursor: 'garmin-cursor-2026-12-18T10:00:00Z',
      records_ingested: 128,
    };
    const validSignature = computeHmacSha256Hex(
      TENANT_A + '\n' + JSON.stringify(payload),
      TEST_SIGNING_SECRET
    );
    const created = await request(app)
      .post('/api/v2/wearable-sync/sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'idem-garmin-001')
      .set('x-webhook-signature', validSignature)
      .send(payload);

    expect(created.status).toBe(201);
    expect(created.body.idempotent_replay).toBe(false);
    expect(created.body.job.provider).toBe('garmin');
    expect(created.body.job.webhook_verified).toBe(true);
    expect(created.body.job.version).toBe(1);
    expect(created.body.job.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof created.body.latency_ms).toBe('number');
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.sparkyfitness.r14.f03.wearable.synced'
    );

    const replay = await request(app)
      .post('/api/v2/wearable-sync/sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'idem-garmin-001')
      .set('x-webhook-signature', validSignature)
      .send(payload);

    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.job.id).toBe(created.body.job.id);
    expect(await persistedCount('r14_f03_wearable_sync_jobs')).toBe(1);
  });

  it('isolates per-tenant degraded mode so degrading Tenant A does NOT degrade Tenant B', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A, ['admin']);
    const tokenB = makeToken(TENANT_B);

    const toggleA = await request(app)
      .post('/api/v2/wearable-sync/degraded-mode')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ degraded: true });
    expect(toggleA.status).toBe(200);
    expect(toggleA.body.tenant_id).toBe(TENANT_A);
    expect(toggleA.body.degraded_mode).toBe(true);

    const healthA = await request(app)
      .get('/api/v2/wearable-sync/healthz')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(healthA.status).toBe(200);
    expect(healthA.body.status).toBe('degraded');
    expect(healthA.body.degraded_mode).toBe(true);

    const healthB = await request(app)
      .get('/api/v2/wearable-sync/healthz')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(healthB.status).toBe(200);
    expect(healthB.body.status).toBe('ok');
    expect(healthB.body.degraded_mode).toBe(false);
  });

  it('enforces optimistic locking with 409 VERSION_CONFLICT on stale expected_version', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'whoop',
              sync_cursor: 'whoop-v1',
              records_ingested: 15,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'whoop',
        sync_cursor: 'whoop-v1',
        records_ingested: 15,
      });
    expect(created.status).toBe(201);
    const jobId = created.body.job.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            jobId +
            '\n' +
            JSON.stringify({
              expected_version: 1,
              sync_cursor: 'whoop-v2',
              records_ingested: 25,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        expected_version: 1,
        sync_cursor: 'whoop-v2',
        records_ingested: 25,
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.job.version).toBe(2);
    expect(okPatch.body.job.sync_cursor).toBe('whoop-v2');

    const conflictPatch = await request(app)
      .patch(`/api/v2/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            jobId +
            '\n' +
            JSON.stringify({
              expected_version: 1,
              sync_cursor: 'whoop-stale',
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        expected_version: 1,
        sync_cursor: 'whoop-stale',
      });
    expect(conflictPatch.status).toBe(409);
    expect(conflictPatch.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('soft-deletes a job and prevents resurrection on subsequent GET', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'apple_health',
              sync_cursor: 'ah-delete-001',
              records_ingested: 7,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'apple_health',
        sync_cursor: 'ah-delete-001',
        records_ingested: 7,
      });
    expect(created.status).toBe(201);
    const jobId = created.body.job.id as string;

    const deleted = await request(app)
      .delete(`/api/v2/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    expect(deleted.body.job.deleted_at).not.toBeNull();

    const afterGet = await request(app)
      .get(`/api/v2/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterGet.status).toBe(404);
    expect(afterGet.body.error.code).toBe('NOT_FOUND');

    const afterList = await request(app)
      .get('/api/v2/wearable-sync/jobs')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterList.status).toBe(200);
    expect(afterList.body.jobs).toHaveLength(0);
  });

  it('returns 429 when the per-tenant rate limiter is exhausted', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const first = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'oura',
              sync_cursor: 'oura-1',
              records_ingested: 1,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'oura',
        sync_cursor: 'oura-1',
        records_ingested: 1,
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'oura',
              sync_cursor: 'oura-2',
              records_ingested: 2,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'oura',
        sync_cursor: 'oura-2',
        records_ingested: 2,
      });
    expect(second.status).toBe(201);

    await setCapacity('f03', 0);
    const third = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'oura',
              sync_cursor: 'oura-3',
              records_ingested: 3,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'oura',
        sync_cursor: 'oura-3',
        records_ingested: 3,
      });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');
  });

  it('streams SSE events via GET /stream with text/event-stream content type', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set(
        'x-webhook-signature',
        computeHmacSha256Hex(
          TENANT_A +
            '\n' +
            JSON.stringify({
              provider: 'apple_health',
              sync_cursor: 'ah-stream-001',
              records_ingested: 99,
            }),
          TEST_SIGNING_SECRET
        )
      )
      .send({
        provider: 'apple_health',
        sync_cursor: 'ah-stream-001',
        records_ingested: 99,
      });
    expect(created.status).toBe(201);

    const streamRes = await request(app)
      .get('/api/v2/wearable-sync/stream')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(streamRes.status).toBe(200);
    const cursorList = String(streamRes.text)
      .split('\n')
      .filter((line) => line.startsWith('id: '))
      .map((line) => line.slice(4));
    expect(cursorList.length).toBeGreaterThan(1);
    expect(streamRes.text).toContain('retry: 2000');
    expect(cursorList[0]).toMatch(/^[a-f0-9]{64}:1$/);
    const resume = (cursor: string) =>
      request(app)
        .get('/api/v2/wearable-sync/stream')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Last-Event-ID', cursor);
    const rest = await resume(cursorList[0]).expect(200);
    expect(rest.text).not.toContain('id: ' + cursorList[0] + '\n');
    expect(rest.text).toContain('id: ' + cursorList[1] + '\n');
    await resume(cursorList[cursorList.length - 1]).expect(204);
    await resume('bad').expect(400);
    const replacement = await resume('0'.repeat(64) + ':1').expect(200);
    expect(replacement.text).toContain('id: ' + cursorList[0] + '\n');
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.text).toContain('event: health');
    expect(streamRes.text).toContain('event: wearable_sync_job');
    expect(streamRes.text).toContain(
      'com.sparkyfitness.r14.f03.wearable.synced'
    );
  });
});
