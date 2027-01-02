import express from 'express';
import { F03WearableSyncRepository } from '../core/apple/f03WearableSyncRepository.js';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../middleware/prodAuthGuard.js';

import {
  tenantA as TENANT_A,
  tenantB as TENANT_B,
  useFeatureTenants,
  databaseSuite,
  featureGuards,
  setCapacity,
} from './helpers/featurePostgres.js';
import { createF04BiometricReadinessRouter } from '../routes/v2/f04BiometricReadinessRoutes.js';
import { personalReadiness } from '../core/biometric/personalReadiness.js';
const TEST_SIGNING_SECRET = 'r14-f04-biometric-readiness-test-secret-key-2026';
const base = '/api/v2/biometric-readiness';
const alias = '/api/v2/rj_sparky_fitness/biometric-recovery-sleep-readiness';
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

function buildTestApp() {
  const app = express(),
    authDbExecutor = createAuthDbExecutorMock();
  app.use(express.json());
  app.use(
    [base, alias],
    ...featureGuards('f04', TEST_SIGNING_SECRET, authDbExecutor),
    createF04BiometricReadinessRouter({
      authDbExecutor,
      signingSecret: TEST_SIGNING_SECRET,
    })
  );
  return { app };
}
const night = (day: number) => ({
  recorded_date: '2026-11-' + String(day).padStart(2, '0'),
  device_id: 'watch',
  hrv_ms: 65,
  resting_hr_bpm: 58,
  sleep_hours: 8,
});
describe('Personal recovery', () => {
  it('ignores unrelated devices, future nights and gaps with no baseline', () => {
    const sample = night(21);
    expect(
      personalReadiness(sample, [
        sample,
        night(22),
        { ...night(1), device_id: 'old' },
      ])
    ).toMatchObject({
      score: null,
      recent_nights: 1,
      baseline_nights: 0,
      missing_reason: 'baseline',
    });
    expect(
      personalReadiness(sample, [
        sample,
        ...Array.from({ length: 14 }, (_, i) => night(i + 1)),
      ])
    ).toMatchObject({ score: null, missing_reason: 'recent' });
  });
});
databaseSuite('Readiness through PostgreSQL admission', () => {
  useFeatureTenants();
  it('offers only verified sleep for the local wake day and drops a disconnected source', async () => {
    const { app } = buildTestApp();
    const feed = new F03WearableSyncRepository();
    const read = (tenant = TENANT_A, zone = 'America/New_York') =>
      request(app)
        .get(alias + '/sleep-sample')
        .set('Authorization', 'Bearer ' + makeBearerToken(tenant))
        .query({
          zone,
          provider: 'garmin',
          device_id: 'watch',
          day: '2026-11-01',
        });
    for (const [id, verified, minutes] of [
      ['a', true, 420],
      ['b', true, 465],
      ['c', false, 600],
    ] as const) {
      await feed.createJob({
        tenantId: TENANT_A,
        actorId: TENANT_A,
        provider: 'garmin',
        deviceId: 'watch',
        recordsIngested: 1,
        webhookVerified: verified,
        idempotencyKey: id,
        syncCursor: id,
        auditChecksum: 'a'.repeat(64),
        samples: [
          {
            sample_id: id,
            metric: 'sleep_minutes',
            observed_at: '2026-11-02T02:00:00Z',
            value: minutes,
          },
        ],
      });
    }
    expect((await read().expect(200)).body.sleep_hours).toBe(7.75);
    await read(TENANT_B).expect(404);
    await read(TENANT_A, 'UTC').expect(404);
    await feed.disconnect(TENANT_A, 'garmin', 'watch');
    await read().expect(404);
  });
  it('rejects unauthenticated requests and spoofed role/permission headers with 401', async () => {
    const { app } = buildTestApp();

    const missingAuth = await request(app).get(
      '/api/v2/biometric-readiness/scores'
    );
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRoles = await request(app)
      .get('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedRoles.status).toBe(401);

    const spoofedPerms = await request(app)
      .post('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-permissions', 'all');
    expect(spoofedPerms.status).toBe(401);
  });

  it('rejects tenant mismatch and read-only API key writes with 403', async () => {
    const { app } = buildTestApp();

    const tenantMismatch = await request(app)
      .get('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatch.status).toBe(403);
    expect(tenantMismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');

    const readOnlyWrite = await request(app)
      .post('/api/v2/biometric-readiness/scores')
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
      .post('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 5, resting_hr_bpm: 55, sleep_hours: 8 });
    expect(invalidHrv.status).toBe(400);
    expect(invalidHrv.body.error.code).toBe('VALIDATION_ERROR');

    const invalidRhr = await request(app)
      .post('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 70, resting_hr_bpm: 180, sleep_hours: 8 });
    expect(invalidRhr.status).toBe(400);

    const invalidSleep = await request(app)
      .post('/api/v2/biometric-readiness/scores')
      .set('Authorization', `Bearer ${token}`)
      .send({ hrv_ms: 70, resting_hr_bpm: 55, sleep_hours: 25 });
    expect(invalidSleep.status).toBe(400);
  });

  it('serializes duplicate observations and rejects stale or deleted replays on either URL', async () => {
    const { app } = buildTestApp(),
      auth = 'Bearer ' + makeBearerToken(TENANT_A);
    const create = (value = night(1), url = base, key = 'first') =>
      request(app)
        .post(url + '/scores')
        .set('Authorization', auth)
        .set('Idempotency-Key', key)
        .send(value);
    const pair = await Promise.all([create(), create(night(1), alias)]);
    expect(pair.map((r: { status: number }) => r.status).sort()).toEqual([
      200, 201,
    ]);
    const row = pair[0].body.data;
    expect(row.id).toBe(pair[1].body.data.id);
    expect(row).toMatchObject({
      version: 1,
      readiness_score: null,
      missing_reason: 'baseline',
      recorded_date: '2026-11-01',
    });
    expect(pair[0].body.event.specversion).toBe('1.0');
    expect(row.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(row.latency_ms).toBeGreaterThanOrEqual(0);
    await create(night(2)).expect(409);
    await create(night(1), base, 'other').expect(409);
    const url = alias + '/scores/' + row.id;
    await request(app)
      .get(url)
      .set('Authorization', 'Bearer ' + makeBearerToken(TENANT_B))
      .expect(404);
    await request(app)
      .patch(url)
      .set('Authorization', auth)
      .send({ hrv_ms: 85, expected_version: 2 })
      .expect(409);
    const change = await request(app)
      .patch(url)
      .set('Authorization', auth)
      .send({ hrv_ms: 85, expected_version: 1 })
      .expect(200);
    expect(change.body.data).toMatchObject({ version: 2, hrv_ms: 85 });
    await request(app)
      .delete(url)
      .set('Authorization', auth)
      .expect(200, { data: true, deleted: true });
    await request(app).get(url).set('Authorization', auth).expect(404);
    await create().expect(409);
  });
  it('recomputes later personal scores after a late correction and deletion', async () => {
    const { app } = buildTestApp(),
      auth = 'Bearer ' + makeBearerToken(TENANT_A);
    const rows = [];
    for (const day of [
      ...Array.from({ length: 14 }, (_, i) => i + 1),
      19,
      20,
      21,
    ]) {
      const r = await request(app)
        .post(base)
        .set('Authorization', auth)
        .send(night(day))
        .expect(201);
      rows.push(r.body.data);
    }
    const last = rows[16];
    expect(last.readiness_score).toBeGreaterThan(0);
    const url = base + '/scores/' + rows[14].id;
    await request(app)
      .patch(url)
      .set('Authorization', auth)
      .send({ hrv_ms: 10, resting_hr_bpm: 120, expected_version: 1 })
      .expect(200);
    const get = () =>
      request(app)
        .get(base + '/scores/' + last.id)
        .set('Authorization', auth)
        .expect(200);
    const changed = (await get()).body.data;
    expect(changed.readiness_score).toBeLessThan(last.readiness_score);
    expect(changed.version).toBe(2);
    await request(app)
      .delete(url)
      .set('Authorization', auth)
      .expect(200, { data: true, deleted: true });
    expect((await get()).body.data).toMatchObject({
      readiness_score: null,
      missing_reason: 'recent',
      version: 3,
    });
  });
  it('shares admission across aliases and resumes a persisted snapshot without duplicates', async () => {
    const { app } = buildTestApp(),
      auth = 'Bearer ' + makeBearerToken(TENANT_A);
    const get = (path: string) =>
      request(app).get(path).set('Authorization', auth);
    await get(base + '/healthz').expect(200);
    await setCapacity('f04', 0);
    await get(alias + '/stream').expect(429);
    await setCapacity('f04', 5);
    const snapshot = await get(base + '/stream').expect(200);
    const ids = String(snapshot.text)
      .split('\n')
      .filter((x) => x.startsWith('id: '))
      .map((x) => x.slice(4));
    expect(ids).toHaveLength(2);
    const tail = await get(alias + '/stream')
      .set('Last-Event-ID', ids[0])
      .expect(200);
    expect(tail.text).toContain('event: readiness.heartbeat');
    expect(tail.text).not.toContain('event: readiness.snapshot');
    await get(base + '/stream')
      .set('Last-Event-ID', ids[1])
      .expect(204);
    await setCapacity('f04', 2, TENANT_A, true);
    await request(app)
      .post(base)
      .set('Authorization', auth)
      .send(night(1))
      .expect(503);
  });
});
