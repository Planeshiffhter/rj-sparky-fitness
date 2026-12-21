import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F43ReadinessStrainRepository,
  type F43ReadinessStrainRow,
  F43_WELLNESS_DISCLAIMER,
  computeReadinessAndStrain,
} from '../../biometrics/readiness/f43ReadinessStrainRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF43ReadinessStrainRouter } from '../../routes/v2/f43ReadinessStrainRoutes.js';

const TEST_SECRET =
  'test-batch8-f43-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111143';
const TENANT_B = '22222222-2222-4222-8222-222222222243';
const WRITE_KEY = 'sk_live_f43_write_key_001';

function createMockDbHarness() {
  const rows: F43ReadinessStrainRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f43-a',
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
          'FROM public.rj_sparky_fitness_readiness_strain_scores_f43'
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
          'INSERT INTO public.rj_sparky_fitness_readiness_strain_scores_f43'
        )
      ) {
        const now = new Date().toISOString();
        const row: F43ReadinessStrainRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          device_class: String(params[2]),
          hrv_ms: Number(params[3]),
          rhr_bpm: Number(params[4]),
          sleep_hours: Number(params[5]),
          readiness_score: Number(params[6]),
          strain_score: Number(params[7]),
          wellness_disclaimer: String(params[8]),
          baseline_digest: String(params[9]),
          status: String(params[10]),
          version: 1,
          payload_json: JSON.parse(String(params[11])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[12]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_readiness_strain_scores_f43'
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
          'FROM public.rj_sparky_fitness_readiness_strain_scores_f43'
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
          'UPDATE public.rj_sparky_fitness_readiness_strain_scores_f43'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          deviceClass,
          hrvMs,
          rhrBpm,
          sleepHours,
          readinessScore,
          strainScore,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          number | null,
          number | null,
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
        if (deviceClass !== null) target.device_class = deviceClass;
        if (hrvMs !== null) target.hrv_ms = hrvMs;
        if (rhrBpm !== null) target.rhr_bpm = rhrBpm;
        if (sleepHours !== null) target.sleep_hours = sleepHours;
        if (readinessScore !== null) target.readiness_score = readinessScore;
        if (strainScore !== null) target.strain_score = strainScore;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_readiness_strain_scores_f43'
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
  const repo = new F43ReadinessStrainRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/readiness-strain',
    createF43ReadinessStrainRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F43 Hardware-Agnostic Readiness & Strain Score', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/readiness-strain/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F43');
    expect(res.body.schema).toBe('biometrics.readiness_strain.v1');
    expect(res.body.disclaimer).toBe(F43_WELLNESS_DISCLAIMER);
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/readiness-strain/scores')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        device_class: 'ring',
        hrv_ms: 68,
        rhr_bpm: 54,
        sleep_hours: 7.5,
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid Zod payloads with 400', async () => {
    const { app } = buildTestApp();
    const badDevice = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_class: 'necklace',
        hrv_ms: 68,
        rhr_bpm: 54,
        sleep_hours: 7.5,
      });
    expect(badDevice.status).toBe(400);
    expect(badDevice.body.error.code).toBe('VALIDATION_ERROR');

    const badSleep = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_class: 'watch',
        hrv_ms: 68,
        rhr_bpm: 54,
        sleep_hours: 30,
      });
    expect(badSleep.status).toBe(400);
    expect(badSleep.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates score with deterministic readiness/strain calculation, disclaimer, SHA-256 baseline_digest, and idempotent replay', async () => {
    const { app } = buildTestApp();
    const expected = computeReadinessAndStrain(72, 52, 7.5);
    const createRes = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f43-1')
      .send({
        device_class: 'ring',
        hrv_ms: 72,
        rhr_bpm: 52,
        sleep_hours: 7.5,
        payload_json: { sensor_fw: '2.4.1' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.device_class).toBe('ring');
    expect(createRes.body.item.readiness_score).toBe(expected.readinessScore);
    expect(createRes.body.item.strain_score).toBe(expected.strainScore);
    expect(createRes.body.item.readiness_score).toBeGreaterThanOrEqual(0);
    expect(createRes.body.item.readiness_score).toBeLessThanOrEqual(100);
    expect(createRes.body.item.strain_score).toBeGreaterThanOrEqual(0);
    expect(createRes.body.item.strain_score).toBeLessThanOrEqual(21.0);
    expect(createRes.body.item.wellness_disclaimer).toBe(
      'non_medical_wellness_only'
    );
    expect(createRes.body.disclaimer).toBe('non_medical_wellness_only');
    expect(createRes.body.item.status).toBe('calibrated');
    expect(createRes.body.item.baseline_digest).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.hardware_agnostic_readiness_strain_score.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/readiness-strain');

    const replayRes = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f43-1')
      .send({
        device_class: 'ring',
        hrv_ms: 72,
        rhr_bpm: 52,
        sleep_hours: 7.5,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('detects low_readiness status when readiness score falls below 60', async () => {
    const { app } = buildTestApp();
    const expected = computeReadinessAndStrain(24, 82, 4.5);
    expect(expected.readinessScore).toBeLessThan(60);

    const res = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_class: 'strap',
        hrv_ms: 24,
        rhr_bpm: 82,
        sleep_hours: 4.5,
      });
    expect(res.status).toBe(201);
    expect(res.body.item.readiness_score).toBe(expected.readinessScore);
    expect(res.body.item.strain_score).toBe(expected.strainScore);
    expect(res.body.item.status).toBe('low_readiness');
    expect(res.body.item.wellness_disclaimer).toBe('non_medical_wellness_only');
  });

  it('enforces optimistic locking on PATCH returning 200 on match and 409 on mismatch', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        device_class: 'watch',
        hrv_ms: 70,
        rhr_bpm: 54,
        sleep_hours: 7.8,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/readiness-strain/scores/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        device_class: 'phone',
        hrv_ms: 22,
        rhr_bpm: 84,
        sleep_hours: 4.0,
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.device_class).toBe('phone');
    expect(patchOk.body.item.status).toBe('low_readiness');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/readiness-strain/scores/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'calibrated' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('soft-deletes scores and prevents resurrection with 404', async () => {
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
      .post('/api/v2/prod/readiness-strain/scores')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        device_class: 'ring',
        hrv_ms: 65,
        rhr_bpm: 56,
        sleep_hours: 7.2,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/readiness-strain/scores/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDelGet = await request(app)
      .get(`/api/v2/prod/readiness-strain/scores/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDelGet.status).toBe(404);

    const afterDelPatch = await request(app)
      .patch(`/api/v2/prod/readiness-strain/scores/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'calibrated' });
    expect(afterDelPatch.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, 503 circuit breaker, and SSE /stream', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/readiness-strain/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: readiness_strain.snapshot');
    expect(sseRes.text).toContain('event: readiness_strain.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const rateApp = buildTestApp(1).app;
    const firstAllowed = await request(rateApp)
      .get('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateApp)
      .get('/api/v2/prod/readiness-strain/scores')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
