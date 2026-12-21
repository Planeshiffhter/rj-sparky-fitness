import express from 'express';
import { describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import {
  computeHmacSha256Hex,
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  F03WearableSyncRepository,
  type WearableProvider,
  type WearableSyncJobRow,
  type WearableSyncStatus,
} from '../../core/apple/f03WearableSyncRepository.js';
import {
  buildWearableWebhookPayload,
  createF03WearableSyncRouter,
} from '../../routes/v2/f03WearableSyncRoutes.js';

const TEST_SIGNING_SECRET = 'sparky-r14-f03-test-signing-secret-2026';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const READONLY_API_KEY = 'sf_ro_wearable_test_key_0001';

interface RecordedSqlQuery {
  tenantId: string;
  sql: string;
  params: unknown[];
}

function toRecord(row: WearableSyncJobRow): Record<string, unknown> {
  return { ...row } as unknown as Record<string, unknown>;
}

function createStatefulMockDb(): {
  clientFactory: DbClientFactory;
  executedQueries: RecordedSqlQuery[];
  rows: WearableSyncJobRow[];
} {
  const rows: WearableSyncJobRow[] = [];
  const executedQueries: RecordedSqlQuery[] = [];

  const clientFactory: DbClientFactory = async (
    tenantId: string
  ): Promise<DbClientLike> => ({
    query: async (
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResultLike> => {
      executedQueries.push({ tenantId, sql, params });
      const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();

      if (
        normalized.startsWith('INSERT INTO PUBLIC.R14_F03_WEARABLE_SYNC_JOBS')
      ) {
        const now = new Date().toISOString();
        const row: WearableSyncJobRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          actor_id: String(params[2]),
          provider: String(params[3]) as WearableProvider,
          sync_cursor: String(params[4]),
          records_ingested: Number(params[5]),
          status: String(params[6]) as WearableSyncStatus,
          webhook_verified: Boolean(params[7]),
          idempotency_key: params[8] === null ? null : String(params[8]),
          audit_checksum: String(params[9]),
          version: 1,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [toRecord(row)], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM PUBLIC.R14_F03_WEARABLE_SYNC_JOBS') &&
        normalized.includes('IDEMPOTENCY_KEY = $2')
      ) {
        const targetTenant = String(params[0]);
        const key = String(params[1]);
        const found = rows.find(
          (r) =>
            r.tenant_id === targetTenant &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return {
          rows: found ? [toRecord(found)] : [],
          rowCount: found ? 1 : 0,
        };
      }

      if (
        normalized.startsWith(
          'SELECT VERSION FROM PUBLIC.R14_F03_WEARABLE_SYNC_JOBS'
        )
      ) {
        const targetTenant = String(params[0]);
        const id = String(params[1]);
        const found = rows.find(
          (r) =>
            r.tenant_id === targetTenant && r.id === id && r.deleted_at === null
        );
        return {
          rows: found ? [{ version: found.version }] : [],
          rowCount: found ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM PUBLIC.R14_F03_WEARABLE_SYNC_JOBS') &&
        normalized.includes('AND ID = $2')
      ) {
        const targetTenant = String(params[0]);
        const id = String(params[1]);
        const found = rows.find(
          (r) =>
            r.tenant_id === targetTenant && r.id === id && r.deleted_at === null
        );
        return {
          rows: found ? [toRecord(found)] : [],
          rowCount: found ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM PUBLIC.R14_F03_WEARABLE_SYNC_JOBS')
      ) {
        const targetTenant = String(params[0]);
        const hasProvider = normalized.includes('AND PROVIDER = $2');
        const provider = hasProvider ? String(params[1]) : null;
        const limit = Number(hasProvider ? params[2] : params[1]);
        const matched = rows
          .filter(
            (r) =>
              r.tenant_id === targetTenant &&
              r.deleted_at === null &&
              (provider === null || r.provider === provider)
          )
          .slice(0, limit)
          .map(toRecord);
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith('UPDATE PUBLIC.R14_F03_WEARABLE_SYNC_JOBS') &&
        normalized.includes('SET DELETED_AT = NOW()')
      ) {
        const targetTenant = String(params[0]);
        const id = String(params[1]);
        const found = rows.find(
          (r) =>
            r.tenant_id === targetTenant && r.id === id && r.deleted_at === null
        );
        if (!found) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        found.deleted_at = now;
        found.version += 1;
        found.updated_at = now;
        return { rows: [toRecord(found)], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE PUBLIC.R14_F03_WEARABLE_SYNC_JOBS') &&
        normalized.includes('AND VERSION = $3')
      ) {
        const targetTenant = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const found = rows.find(
          (r) =>
            r.tenant_id === targetTenant &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!found) {
          return { rows: [], rowCount: 0 };
        }
        if (params[3] !== null) {
          found.sync_cursor = String(params[3]);
        }
        if (params[4] !== null) {
          found.records_ingested = Number(params[4]);
        }
        if (params[5] !== null) {
          found.status = String(params[5]) as WearableSyncStatus;
        }
        found.audit_checksum = String(params[6]);
        found.version += 1;
        found.updated_at = new Date().toISOString();
        return { rows: [toRecord(found)], rowCount: 1 };
      }

      throw new Error(`Unhandled SQL in mock DB: ${sql}`);
    },
    release: () => undefined,
  });

  return { clientFactory, executedQueries, rows };
}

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

function buildTestApp(opts?: { resilience?: TenantResilienceController }) {
  const db = createStatefulMockDb();
  const repository = new F03WearableSyncRepository(db.clientFactory);
  const resilience = opts?.resilience ?? new TenantResilienceController();
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/f03/wearable-sync',
    createF03WearableSyncRouter({
      repository,
      authDbExecutor: createAuthDbExecutor(),
      signingSecret: TEST_SIGNING_SECRET,
      resilience,
    })
  );
  return { app, db, resilience };
}

describe('R14-F03 Wearable Sync Production Backend', () => {
  it('returns 401 when credentials are missing or spoofed role headers are sent', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const missingAuth = await request(app).get('/api/v2/f03/wearable-sync');
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRoles = await request(app)
      .get('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedRoles.status).toBe(401);
    expect(spoofedRoles.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 INVALID_WEBHOOK_SIGNATURE for an invalid HMAC-SHA256 webhook signature', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const res = await request(app)
      .post('/api/v2/f03/wearable-sync/sync')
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
      .get('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('x-tenant-id', TENANT_B);
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');

    const readOnlyWrite = await request(app)
      .post('/api/v2/f03/wearable-sync')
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
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'unknown_band',
        sync_cursor: 'cursor-001',
        records_ingested: 5,
      });
    expect(invalidProvider.status).toBe(400);
    expect(invalidProvider.body.error.code).toBe('VALIDATION_ERROR');

    const negativeRecords = await request(app)
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'oura',
        sync_cursor: 'cursor-002',
        records_ingested: -3,
      });
    expect(negativeRecords.status).toBe(400);
    expect(negativeRecords.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates a sync job with valid HMAC signature, deduplicates by Idempotency-Key, emits CloudEvents 1.0, and executes real SQL', async () => {
    const { app, db } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const payload = {
      provider: 'garmin' as const,
      sync_cursor: 'garmin-cursor-2026-12-18T10:00:00Z',
      records_ingested: 128,
    };
    const canonical = buildWearableWebhookPayload(
      payload.provider,
      payload.sync_cursor,
      payload.records_ingested
    );
    const validSignature = computeHmacSha256Hex(canonical, TEST_SIGNING_SECRET);

    const created = await request(app)
      .post('/api/v2/f03/wearable-sync/sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'idem-garmin-001')
      .send({
        ...payload,
        webhook_signature: validSignature,
      });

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
      .post('/api/v2/f03/wearable-sync/sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'idem-garmin-001')
      .send({
        ...payload,
        webhook_signature: validSignature,
      });

    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.job.id).toBe(created.body.job.id);
    expect(db.rows).toHaveLength(1);
    expect(
      db.executedQueries.some((q) =>
        q.sql.includes('INSERT INTO public.r14_f03_wearable_sync_jobs')
      )
    ).toBe(true);
    expect(
      db.executedQueries.some((q) => q.sql.includes('idempotency_key = $2'))
    ).toBe(true);
  });

  it('isolates per-tenant degraded mode so degrading Tenant A does NOT degrade Tenant B', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);
    const tokenB = makeToken(TENANT_B);

    const toggleA = await request(app)
      .post('/api/v2/f03/wearable-sync/degraded-mode')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ degraded: true });
    expect(toggleA.status).toBe(200);
    expect(toggleA.body.tenant_id).toBe(TENANT_A);
    expect(toggleA.body.degraded_mode).toBe(true);

    const healthA = await request(app)
      .get('/api/v2/f03/wearable-sync/healthz')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(healthA.status).toBe(200);
    expect(healthA.body.status).toBe('degraded');
    expect(healthA.body.degraded_mode).toBe(true);

    const healthB = await request(app)
      .get('/api/v2/f03/wearable-sync/healthz')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(healthB.status).toBe(200);
    expect(healthB.body.status).toBe('ok');
    expect(healthB.body.degraded_mode).toBe(false);
  });

  it('enforces optimistic locking with 409 VERSION_CONFLICT on stale expected_version', async () => {
    const { app } = buildTestApp();
    const tokenA = makeToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'whoop',
        sync_cursor: 'whoop-v1',
        records_ingested: 15,
      });
    expect(created.status).toBe(201);
    const jobId = created.body.job.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/f03/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        expected_version: 1,
        sync_cursor: 'whoop-v2',
        records_ingested: 25,
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.job.version).toBe(2);
    expect(okPatch.body.job.sync_cursor).toBe('whoop-v2');

    const conflictPatch = await request(app)
      .patch(`/api/v2/f03/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`)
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
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'apple_health',
        sync_cursor: 'ah-delete-001',
        records_ingested: 7,
      });
    expect(created.status).toBe(201);
    const jobId = created.body.job.id as string;

    const deleted = await request(app)
      .delete(`/api/v2/f03/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    expect(deleted.body.job.deleted_at).not.toBeNull();

    const afterGet = await request(app)
      .get(`/api/v2/f03/wearable-sync/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterGet.status).toBe(404);
    expect(afterGet.body.error.code).toBe('NOT_FOUND');

    const afterList = await request(app)
      .get('/api/v2/f03/wearable-sync/jobs')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterList.status).toBe(200);
    expect(afterList.body.jobs).toHaveLength(0);
  });

  it('returns 429 when the per-tenant rate limiter is exhausted', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = buildTestApp({ resilience });
    const tokenA = makeToken(TENANT_A);

    const first = await request(app)
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'oura',
        sync_cursor: 'oura-1',
        records_ingested: 1,
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'oura',
        sync_cursor: 'oura-2',
        records_ingested: 2,
      });
    expect(second.status).toBe(201);

    const third = await request(app)
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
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
      .post('/api/v2/f03/wearable-sync')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        provider: 'apple_health',
        sync_cursor: 'ah-stream-001',
        records_ingested: 99,
      });
    expect(created.status).toBe(201);

    const streamRes = await request(app)
      .get('/api/v2/f03/wearable-sync/stream')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.text).toContain('event: health');
    expect(streamRes.text).toContain('event: wearable_sync_job');
    expect(streamRes.text).toContain(
      'com.sparkyfitness.r14.f03.wearable.synced'
    );
  });
});
