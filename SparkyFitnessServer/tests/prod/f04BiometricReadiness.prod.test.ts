import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  TenantResilienceController,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  F04BiometricReadinessRepository,
  type BiometricReadinessRow,
  type ReadinessBand,
} from '../../core/biometric/f04BiometricReadinessRepository.js';
import {
  computeDeterministicReadinessScore,
  createF04BiometricReadinessRouter,
} from '../../routes/v2/f04BiometricReadinessRoutes.js';

const TEST_SIGNING_SECRET = 'r14-f04-biometric-readiness-test-secret-key-2026';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const READ_ONLY_API_KEY = 'sf_readonly_key_r14_f04_test';

function makeBearerToken(
  tenantId: string,
  roles: ('owner' | 'admin' | 'coach' | 'member' | 'viewer')[] = ['member']
): string {
  return signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

interface MockDbHarness {
  recordedSql: string[];
  rows: BiometricReadinessRow[];
  clientFactory: (tenantId: string) => Promise<DbClientLike>;
}

function createStatefulSqlMockDb(): MockDbHarness {
  const recordedSql: string[] = [];
  const rows: BiometricReadinessRow[] = [];

  const clientFactory = async (_tenantId: string): Promise<DbClientLike> => ({
    query: async (
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResultLike> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedSql.push(normalized);

      if (
        normalized.startsWith('INSERT INTO public.r14_f04_biometric_readiness')
      ) {
        const nowIso = new Date().toISOString();
        const inserted: BiometricReadinessRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          actor_id: String(params[2]),
          hrv_ms: Number(params[3]),
          resting_hr_bpm: Number(params[4]),
          sleep_hours: Number(params[5]),
          readiness_score: Number(params[6]),
          readiness_band: String(params[7]) as ReadinessBand,
          latency_ms: Number(params[8]),
          notes: params[9] === null ? null : String(params[9]),
          idempotency_key: params[10] === null ? null : String(params[10]),
          audit_checksum: String(params[11]),
          version: 1,
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        rows.push(inserted);
        return {
          rows: [inserted as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.includes('FROM public.r14_f04_biometric_readiness') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const key = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.includes('SELECT id, version') &&
        normalized.includes('FROM public.r14_f04_biometric_readiness')
      ) {
        const id = String(params[0]);
        const tenantId = String(params[1]);
        const match = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        return {
          rows: match ? [{ id: match.id, version: match.version }] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.includes('FROM public.r14_f04_biometric_readiness') &&
        normalized.includes('WHERE id = $1')
      ) {
        const id = String(params[0]);
        const tenantId = String(params[1]);
        const match = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.includes('FROM public.r14_f04_biometric_readiness') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0]);
        const limit = Number(params[1] ?? 50);
        const filtered = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice()
          .reverse()
          .slice(0, limit);
        return {
          rows: filtered.map((r) => r as unknown as Record<string, unknown>),
          rowCount: filtered.length,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f04_biometric_readiness') &&
        normalized.includes('deleted_at = NOW()')
      ) {
        const id = String(params[0]);
        const tenantId = String(params[1]);
        const target = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        const nowIso = new Date().toISOString();
        target.deleted_at = nowIso;
        target.updated_at = nowIso;
        target.version += 1;
        return {
          rows: [target as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f04_biometric_readiness') &&
        normalized.includes('AND version = $11')
      ) {
        const id = String(params[8]);
        const tenantId = String(params[9]);
        const expectedVersion = Number(params[10]);
        const target = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        target.hrv_ms = Number(params[0]);
        target.resting_hr_bpm = Number(params[1]);
        target.sleep_hours = Number(params[2]);
        target.readiness_score = Number(params[3]);
        target.readiness_band = String(params[4]) as ReadinessBand;
        target.latency_ms = Number(params[5]);
        target.notes = params[6] === null ? null : String(params[6]);
        target.audit_checksum = String(params[7]);
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return {
          rows: [target as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      throw new Error(`Unexpected SQL statement in test mock: ${normalized}`);
    },
    release: (): void => {
      // no-op for mock client
    },
  });

  return { recordedSql, rows, clientFactory };
}

function createAuthDbExecutorMock(): AuthDbExecutor {
  const readOnlyKeyHash = sha256Hex(READ_ONLY_API_KEY);
  return {
    query: async (_sql: string, params: unknown[] = []) => {
      if (params[0] === readOnlyKeyHash) {
        return {
          rows: [
            {
              id: 'api-key-ro-1',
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

function buildTestApp(opts?: { resilience?: TenantResilienceController }) {
  const db = createStatefulSqlMockDb();
  const repository = new F04BiometricReadinessRepository(db.clientFactory);
  const authDbExecutor = createAuthDbExecutorMock();
  const resilience = opts?.resilience ?? new TenantResilienceController();

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/r14/f04/biometric-readiness',
    createF04BiometricReadinessRouter({
      repository,
      authDbExecutor,
      signingSecret: TEST_SIGNING_SECRET,
      resilience,
    })
  );

  return { app, db, resilience };
}

describe('R14-F04 Biometric Recovery & Sleep Readiness (4-layer prod)', () => {
  it('rejects unauthenticated requests and spoofed role/permission headers with 401', async () => {
    const { app } = buildTestApp();

    const missingAuth = await request(app).get(
      '/api/v2/r14/f04/biometric-readiness/scores'
    );
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRoles = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedRoles.status).toBe(401);

    const spoofedPerms = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-permissions', 'all');
    expect(spoofedPerms.status).toBe(401);
  });

  it('rejects tenant mismatch and read-only API key writes with 403', async () => {
    const { app } = buildTestApp();

    const tenantMismatch = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatch.status).toBe(403);
    expect(tenantMismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');

    const readOnlyWrite = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('x-api-key', READ_ONLY_API_KEY)
      .send({
        hrv_ms: 85,
        resting_hr_bpm: 54,
        sleep_hours: 7.8,
      });
    expect(readOnlyWrite.status).toBe(403);
    expect(readOnlyWrite.body.error.code).toBe('FORBIDDEN_ROLE');
  });

  it('rejects out-of-range biometric inputs with 400 validation errors', async () => {
    const { app } = buildTestApp();
    const token = makeBearerToken(TENANT_A);

    const invalidHrv = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 5, resting_hr_bpm: 55, sleep_hours: 8 });
    expect(invalidHrv.status).toBe(400);
    expect(invalidHrv.body.error.code).toBe('VALIDATION_ERROR');

    const invalidRhr = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 70, resting_hr_bpm: 180, sleep_hours: 8 });
    expect(invalidRhr.status).toBe(400);

    const invalidSleep = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 70, resting_hr_bpm: 55, sleep_hours: 25 });
    expect(invalidSleep.status).toBe(400);
  });

  it('creates score with deterministic readiness, server-measured latency, Idempotency-Key dedup, CloudEvents 1.0, and real SQL', async () => {
    const { app, db } = buildTestApp();
    const token = makeBearerToken(TENANT_A);

    const expected = computeDeterministicReadinessScore(92, 52, 8);
    expect(expected.score).toBeGreaterThanOrEqual(0);
    expect(expected.score).toBeLessThanOrEqual(100);
    expect(expected.score).toBe(
      computeDeterministicReadinessScore(92, 52, 8).score
    );

    const createRes = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f04-001')
      .send({
        hrv_ms: 92,
        resting_hr_bpm: 52,
        sleep_hours: 8,
        notes: 'Rested after easy aerobic day',
        latency_ms: 999999,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.data.readiness_score).toBe(expected.score);
    expect(createRes.body.data.readiness_band).toBe(expected.band);
    expect(createRes.body.data.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof createRes.body.latency_ms).toBe('number');
    expect(createRes.body.latency_ms).toBeGreaterThanOrEqual(0);
    expect(createRes.body.latency_ms).toBeLessThan(5000);
    expect(createRes.body.data.latency_ms).toBeLessThan(5000);

    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.sparkyfitness.r14.f04.readiness.computed'
    );
    expect(createRes.body.event.subject).toBe(createRes.body.data.id);

    // Verify Idempotency-Key deduplication
    const replayRes = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f04-001')
      .send({
        hrv_ms: 92,
        resting_hr_bpm: 52,
        sleep_hours: 8,
      });

    expect(replayRes.status).toBe(201);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.data.id).toBe(createRes.body.data.id);
    expect(db.rows).toHaveLength(1);
    expect(
      db.recordedSql.some((s) =>
        s.startsWith('INSERT INTO public.r14_f04_biometric_readiness')
      )
    ).toBe(true);
  });

  it('supports list, get, optimistic locking 409 conflict, soft-delete, and 404 non-resurrection', async () => {
    const { app, db } = buildTestApp();
    const tokenA = makeBearerToken(TENANT_A);
    const tokenB = makeBearerToken(TENANT_B);

    const created = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ hrv_ms: 65, resting_hr_bpm: 60, sleep_hours: 7 });
    expect(created.status).toBe(201);
    const scoreId = String(created.body.data.id);

    const listRes = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const getRes = await request(app)
      .get(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.id).toBe(scoreId);

    // Cross-tenant isolation: Tenant B receives 404
    const crossTenantGet = await request(app)
      .get(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossTenantGet.status).toBe(404);

    // Successful PATCH increments version from 1 -> 2
    const patchOk = await request(app)
      .patch(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ expected_version: 1, sleep_hours: 8.5, notes: 'Updated sleep' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.data.version).toBe(2);

    // Stale expected_version returns 409 VERSION_CONFLICT
    const patchConflict = await request(app)
      .patch(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ expected_version: 1, sleep_hours: 6 });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');

    // Soft-delete returns 200 and subsequent GET returns 404 (non-resurrection)
    const delRes = await request(app)
      .delete(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDeleteGet = await request(app)
      .get(`/api/v2/r14/f04/biometric-readiness/scores/${scoreId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(afterDeleteGet.status).toBe(404);

    expect(
      db.recordedSql.some((s) =>
        s.startsWith('UPDATE public.r14_f04_biometric_readiness')
      )
    ).toBe(true);
  });

  it('enforces per-tenant 429 rate limiting, serves SSE /stream, and exposes /healthz', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = buildTestApp({ resilience });
    const tokenA = makeBearerToken(TENANT_A);
    const tokenB = makeBearerToken(TENANT_B);

    const healthRes = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/healthz')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.tenant_id).toBe(TENANT_A);

    // Consume 2 tokens for Tenant A (1 create + 1 SSE stream)
    const first = await request(app)
      .post('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ hrv_ms: 80, resting_hr_bpm: 56, sleep_hours: 7.5 });
    expect(first.status).toBe(201);

    const sseRes = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/stream')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(sseRes.status).toBe(200);
    expect(String(sseRes.headers['content-type'])).toContain(
      'text/event-stream'
    );
    expect(sseRes.text).toContain('event: readiness.snapshot');
    expect(sseRes.text).toContain('event: readiness.heartbeat');

    // Third request for Tenant A hits 429
    const rateLimited = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMITED');

    // Tenant B remains unaffected by Tenant A's rate limit
    const tenantBRes = await request(app)
      .get('/api/v2/r14/f04/biometric-readiness/scores')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(tenantBRes.status).toBe(200);
  });
});
