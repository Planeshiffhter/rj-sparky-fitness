import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import { F07OfflineWorkoutRepository } from '../../core/offline-first/f07OfflineWorkoutRepository.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import { createF07OfflineWorkoutRouter } from '../../routes/v2/f07OfflineWorkoutRoutes.js';

const TEST_SECRET = 'r14-f07-test-signing-secret-32chars!!';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const READONLY_API_KEY = 'sf_readonly_key_f07_test';
const WRITE_API_KEY = 'sf_write_key_f07_test';

interface StoredSyncRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  device_id: string;
  workout_name: string;
  offline_payload: string;
  client_sequence: number;
  sync_status: string;
  conflict_resolution: string;
  version: number;
  idempotency_key: string | null;
  audit_checksum: string;
  recorded_at: string;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createStatefulMockPg(): {
  clientFactory: DbClientFactory;
  recordedQueries: RecordedQuery[];
  rows: StoredSyncRow[];
} {
  const rows: StoredSyncRow[] = [];
  const recordedQueries: RecordedQuery[] = [];

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedQueries.push({ sql: normalized, params: [...params] });

      if (normalized.startsWith('SELECT')) {
        if (
          normalized.includes('FROM public.r14_f07_offline_workout_sync') &&
          normalized.includes('idempotency_key = $2')
        ) {
          const tenantId = String(params[0]);
          const idemKey = String(params[1]);
          const found = rows.find(
            (r) =>
              r.tenant_id === tenantId &&
              r.idempotency_key === idemKey &&
              r.deleted_at === null
          );
          return {
            rows: found ? [found as unknown as Record<string, unknown>] : [],
            rowCount: found ? 1 : 0,
          };
        }

        if (
          normalized.includes('FROM public.r14_f07_offline_workout_sync') &&
          normalized.includes('WHERE id = $1 AND tenant_id = $2')
        ) {
          const id = String(params[0]);
          const tenantId = String(params[1]);
          const found = rows.find(
            (r) =>
              r.id === id && r.tenant_id === tenantId && r.deleted_at === null
          );
          return {
            rows: found ? [found as unknown as Record<string, unknown>] : [],
            rowCount: found ? 1 : 0,
          };
        }

        if (
          normalized.includes('FROM public.r14_f07_offline_workout_sync') &&
          normalized.includes('WHERE tenant_id = $1 AND deleted_at IS NULL')
        ) {
          const tenantId = String(params[0]);
          const limit = Number(params[1] ?? 50);
          const matched = rows
            .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
            .slice(0, limit);
          return {
            rows: matched.map((m) => m as unknown as Record<string, unknown>),
            rowCount: matched.length,
          };
        }

        return { rows: [], rowCount: 0 };
      }

      if (
        normalized.startsWith('INSERT INTO public.r14_f07_offline_workout_sync')
      ) {
        const now = new Date().toISOString();
        const syncStatus = String(params[7]);
        const row: StoredSyncRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          actor_id: String(params[2]),
          device_id: String(params[3]),
          workout_name: String(params[4]),
          offline_payload: String(params[5]),
          client_sequence: Number(params[6]),
          sync_status: syncStatus,
          conflict_resolution: String(params[8]),
          version: 1,
          idempotency_key: params[9] ? String(params[9]) : null,
          audit_checksum: String(params[10]),
          recorded_at: String(params[11]),
          synced_at: syncStatus === 'synced' ? now : null,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f07_offline_workout_sync') &&
        normalized.includes('version = $3')
      ) {
        const id = String(params[0]);
        const tenantId = String(params[1]);
        const expectedVersion = Number(params[2]);
        const row = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!row) {
          return { rows: [], rowCount: 0 };
        }
        if (params[3] !== null && params[3] !== undefined) {
          row.workout_name = String(params[3]);
        }
        if (params[4] !== null && params[4] !== undefined) {
          row.offline_payload = String(params[4]);
        }
        if (params[5] !== null && params[5] !== undefined) {
          row.client_sequence = Number(params[5]);
        }
        if (params[6] !== null && params[6] !== undefined) {
          row.sync_status = String(params[6]);
        }
        if (params[7] !== null && params[7] !== undefined) {
          row.conflict_resolution = String(params[7]);
        }
        row.audit_checksum = String(params[8]);
        if (row.sync_status === 'synced' && !row.synced_at) {
          row.synced_at = new Date().toISOString();
        }
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f07_offline_workout_sync') &&
        normalized.includes("sync_status = 'deleted'")
      ) {
        const id = String(params[0]);
        const tenantId = String(params[1]);
        const row = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        if (!row) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        row.deleted_at = now;
        row.sync_status = 'deleted';
        row.version += 1;
        row.updated_at = now;
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      return { rows: [], rowCount: 0 };
    },
    release(): void {
      // no-op for mock client
    },
  };

  const clientFactory: DbClientFactory = async () => client;
  return { clientFactory, recordedQueries, rows };
}

function createMockAuthDbExecutor(): AuthDbExecutor {
  const recordsByDigest = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_API_KEY),
      {
        id: 'key-ro-f07',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_API_KEY),
      {
        id: 'key-rw-f07',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);

  return {
    async query(_sql: string, params: unknown[] = []) {
      const digest = String(params[0] ?? '');
      const row = recordsByDigest.get(digest);
      return { rows: row ? [row] : [] };
    },
  };
}

function makeBearer(tenantId: string): string {
  const token = signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SECRET
  );
  return `Bearer ${token}`;
}

function buildTestApp(opts?: { resilience?: TenantResilienceController }) {
  const mockPg = createStatefulMockPg();
  const repository = new F07OfflineWorkoutRepository(mockPg.clientFactory);
  const router = createF07OfflineWorkoutRouter({
    repository,
    authOptions: {
      dbExecutor: createMockAuthDbExecutor(),
      signingSecret: TEST_SECRET,
    },
    resilience: opts?.resilience,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/offline-workouts', router);
  app.use(
    '/api/v2/rj_sparky_fitness/offline-first-mobile-workout-mode',
    router
  );
  return { app, mockPg };
}

const VALID_SYNC_PAYLOAD = {
  device_id: 'ios-iphone-16-pro-01',
  workout_name: 'Offline Lower Body Strength',
  client_sequence: 42,
  sync_status: 'synced',
  conflict_resolution: 'client_wins',
  recorded_at: '2026-12-18T18:30:00.000Z',
  offline_payload: {
    duration_seconds: 3120,
    notes: 'Completed in basement gym with airplane mode enabled',
    sets: [
      {
        exercise_key: 'back_squat',
        exercise_name: 'Barbell Back Squat',
        reps: 5,
        weight_kg: 120,
        rpe: 8.5,
        completed: true,
      },
      {
        exercise_key: 'rdl',
        exercise_name: 'Romanian Deadlift',
        reps: 8,
        weight_kg: 90,
        rpe: 8,
        completed: true,
      },
    ],
  },
};

describe('R14-F07 Offline-First Mobile Workout Mode — Production Backend', () => {
  it('exposes /healthz without auth and sets Cache-Control: no-store', async () => {
    const { app } = buildTestApp();

    const healthA = await request(app).get('/api/v2/offline-workouts/healthz');
    expect(healthA.status).toBe(200);
    expect(healthA.headers['cache-control']).toBe('no-store');
    expect(healthA.body.status).toBe('ok');
    expect(healthA.body.feature).toBe(
      'r14-f07-offline-first-mobile-workout-mode'
    );

    const healthB = await request(app).get(
      '/api/v2/rj_sparky_fitness/offline-first-mobile-workout-mode/healthz'
    );
    expect(healthB.status).toBe(200);
    expect(healthB.body.table).toBe('public.r14_f07_offline_workout_sync');
  });

  it('rejects unauthenticated requests and spoofable role/permission headers with 401', async () => {
    const { app } = buildTestApp();

    const unauth = await request(app).get('/api/v2/offline-workouts/sync-jobs');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHENTICATED');
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofRoles = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-actor-roles', 'owner');
    expect(spoofRoles.status).toBe(401);
    expect(spoofRoles.body.error.code).toBe('UNAUTHENTICATED');

    const spoofPerms = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-actor-permissions', 'admin:all');
    expect(spoofPerms.status).toBe(401);
    expect(spoofPerms.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects read-only API key on writes and x-tenant-id mismatch with 403', async () => {
    const { app } = buildTestApp();

    const roWrite = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('x-api-key', READONLY_API_KEY)
      .send(VALID_SYNC_PAYLOAD);
    expect(roWrite.status).toBe(403);
    expect(roWrite.body.error.code).toBe('FORBIDDEN_ROLE');

    const tenantMismatch = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', makeBearer(TENANT_A))
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatch.status).toBe(403);
    expect(tenantMismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');
  });

  it('rejects invalid Zod payloads with 400 VALIDATION_ERROR', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const invalidCreate = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', auth)
      .send({
        device_id: '',
        workout_name: '',
        client_sequence: -5,
        offline_payload: {
          duration_seconds: -10,
          sets: [],
        },
      });
    expect(invalidCreate.status).toBe(400);
    expect(invalidCreate.body.error.code).toBe('VALIDATION_ERROR');

    const invalidPatch = await request(app)
      .patch('/api/v2/offline-workouts/sync-jobs/some-id')
      .set('Authorization', auth)
      .send({
        expected_version: 1,
      });
    expect(invalidPatch.status).toBe(400);
    expect(invalidPatch.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates sync job with CloudEvents 1.0, real SQL, SHA-256 checksum, and 200 idempotent replay', async () => {
    const { app, mockPg } = buildTestApp();

    const createRes = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('x-api-key', WRITE_API_KEY)
      .set('Idempotency-Key', 'idem-f07-sync-001')
      .send(VALID_SYNC_PAYLOAD);

    expect(createRes.status).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.item.workout_name).toBe(
      'Offline Lower Body Strength'
    );
    expect(createRes.body.item.version).toBe(1);
    expect(createRes.body.item.offline_payload.sets).toHaveLength(2);
    expect(createRes.body.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    expect(createRes.body.cloud_event.type).toBe(
      'com.vitatalent.r14.offline_first_mobile_workout_mode.v1'
    );
    expect(
      mockPg.recordedQueries.some((q) =>
        q.sql.includes('INSERT INTO public.r14_f07_offline_workout_sync')
      )
    ).toBe(true);

    const replayRes = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('x-api-key', WRITE_API_KEY)
      .set('Idempotency-Key', 'idem-f07-sync-001')
      .send(VALID_SYNC_PAYLOAD);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
    expect(mockPg.rows).toHaveLength(1);
  });

  it('supports list, get, optimistic locking 409/200, and soft delete with 404 non-resurrection', async () => {
    const { app, mockPg } = buildTestApp();
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const created = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA)
      .send(VALID_SYNC_PAYLOAD);
    const jobId = String(created.body.item.id);

    const listRes = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.items[0].id).toBe(jobId);

    const getRes = await request(app)
      .get(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.device_id).toBe('ios-iphone-16-pro-01');

    const crossTenantGet = await request(app)
      .get(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authB);
    expect(crossTenantGet.status).toBe(404);
    expect(crossTenantGet.body.error.code).toBe('NOT_FOUND');

    const conflictRes = await request(app)
      .patch(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA)
      .send({
        expected_version: 99,
        workout_name: 'Stale Version Write',
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('VERSION_CONFLICT');

    const updateRes = await request(app)
      .patch(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA)
      .send({
        expected_version: 1,
        workout_name: 'Synced Lower Body Strength',
        sync_status: 'synced',
        conflict_resolution: 'merged',
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.item.version).toBe(2);
    expect(updateRes.body.item.workout_name).toBe('Synced Lower Body Strength');
    expect(updateRes.body.item.conflict_resolution).toBe('merged');
    expect(
      mockPg.recordedQueries.some(
        (q) =>
          q.sql.includes('UPDATE public.r14_f07_offline_workout_sync') &&
          q.sql.includes('version = $3')
      )
    ).toBe(true);

    const deleteRes = await request(app)
      .delete(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);
    expect(deleteRes.body.item.sync_status).toBe('deleted');
    expect(deleteRes.body.item.deleted_at).not.toBeNull();

    const getAfterDelete = await request(app)
      .get(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA);
    expect(getAfterDelete.status).toBe(404);
    expect(getAfterDelete.body.error.code).toBe('NOT_FOUND');

    const patchAfterDelete = await request(app)
      .patch(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA)
      .send({
        expected_version: 3,
        workout_name: 'Attempted Resurrection',
      });
    expect(patchAfterDelete.status).toBe(404);

    const deleteAgain = await request(app)
      .delete(`/api/v2/offline-workouts/sync-jobs/${jobId}`)
      .set('Authorization', authA);
    expect(deleteAgain.status).toBe(404);

    const listAfterDelete = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA);
    expect(listAfterDelete.status).toBe(200);
    expect(listAfterDelete.body.count).toBe(0);
  });

  it('streams SSE sync progress and enforces per-tenant 429 rate limiting and circuit breaker fallback', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 3,
      refillPerSec: 0,
      failureThreshold: 2,
    });
    const { app } = buildTestApp({ resilience });
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const created = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA)
      .send(VALID_SYNC_PAYLOAD);
    expect(created.status).toBe(201);
    const jobId = String(created.body.item.id);

    const sseRes = await request(app)
      .get(`/api/v2/offline-workouts/sync-jobs/${jobId}/stream`)
      .set('Authorization', authA);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: sync.progress');
    expect(sseRes.text).toContain('event: sync.cloudevent');
    expect(sseRes.text).toContain(
      'com.vitatalent.r14.offline_first_mobile_workout_mode.v1'
    );

    const listOk = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA);
    expect(listOk.status).toBe(200);

    const rateLimited = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authA);
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMITED');

    const tenantBOk = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authB);
    expect(tenantBOk.status).toBe(200);

    resilience.recordFailure(TENANT_B);
    resilience.recordFailure(TENANT_B);

    const degradedList = await request(app)
      .get('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authB);
    expect(degradedList.status).toBe(200);
    expect(degradedList.body.degraded_mode).toBe(true);
    expect(degradedList.body.circuit_open).toBe(true);
    expect(degradedList.body.fallback).toBe(true);

    const circuitOpenWrite = await request(app)
      .post('/api/v2/offline-workouts/sync-jobs')
      .set('Authorization', authB)
      .send(VALID_SYNC_PAYLOAD);
    expect(circuitOpenWrite.status).toBe(503);
    expect(circuitOpenWrite.body.error.code).toBe('CIRCUIT_OPEN');
  });
});
