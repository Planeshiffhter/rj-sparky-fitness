import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import {
  type F45InputModality,
  type F45MealLogStatus,
  type F45MultimodalMealLogRow,
  F45MultimodalMealRepository,
} from '../../nutrition/multimodal/f45MultimodalMealRepository.js';
import { createF45MultimodalMealRouter } from '../../routes/v2/f45MultimodalMealRoutes.js';

const TEST_SECRET =
  'test-batch9-f45-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111145';
const TENANT_B = '22222222-2222-4222-8222-222222222245';
const WRITE_KEY = 'sk_live_f45_write_key_001';

function createMockDbHarness() {
  const rows: F45MultimodalMealLogRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f45-a',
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
          'FROM public.rj_sparky_fitness_multimodal_meal_logs_f45'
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
          'INSERT INTO public.rj_sparky_fitness_multimodal_meal_logs_f45'
        )
      ) {
        const now = new Date().toISOString();
        const row: F45MultimodalMealLogRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          input_modality: String(params[2]) as F45InputModality,
          locale_code: String(params[3]),
          estimated_grams: Number(params[4]),
          estimated_kcal: Number(params[5]),
          log_latency_ms: Number(params[6]),
          ephemeral_media_purged: Boolean(params[7]),
          media_sha256: String(params[8]),
          status: String(params[9]) as F45MealLogStatus,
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
          'FROM public.rj_sparky_fitness_multimodal_meal_logs_f45'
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
          'FROM public.rj_sparky_fitness_multimodal_meal_logs_f45'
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
          'UPDATE public.rj_sparky_fitness_multimodal_meal_logs_f45'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          inputModality,
          localeCode,
          estimatedGrams,
          estimatedKcal,
          logLatencyMs,
          ephemeralMediaPurged,
          mediaSha256,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          F45InputModality | null,
          string | null,
          number | null,
          number | null,
          number | null,
          boolean | null,
          string | null,
          F45MealLogStatus | null,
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
        if (inputModality !== null) target.input_modality = inputModality;
        if (localeCode !== null) target.locale_code = localeCode;
        if (estimatedGrams !== null) target.estimated_grams = estimatedGrams;
        if (estimatedKcal !== null) target.estimated_kcal = estimatedKcal;
        if (logLatencyMs !== null) target.log_latency_ms = logLatencyMs;
        if (ephemeralMediaPurged !== null) {
          target.ephemeral_media_purged = ephemeralMediaPurged;
        }
        if (mediaSha256 !== null) target.media_sha256 = mediaSha256;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_multimodal_meal_logs_f45'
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
  const repo = new F45MultimodalMealRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/multimodal-meal',
    createF45MultimodalMealRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F45 Multimodal Plate Photo & R10 Voice Meal Log', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/multimodal-meal/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F45');
    expect(res.body.schema).toBe('nutrition.multimodal_meal.v1');
    expect(res.body.sla_target).toBe('< 8s meal log time');
  });

  it('rejects unauthenticated requests (401) and cross-tenant spoofing (403)', async () => {
    const { app } = buildTestApp();
    const unauthRes = await request(app)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(unauthRes.status).toBe(401);

    const spoofRes = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        input_modality: 'plate_photo',
        locale_code: 'en-IN',
        estimated_grams: 320,
        estimated_kcal: 540,
        log_latency_ms: 2100,
        ephemeral_media_purged: true,
        media_ref: 'ephemeral://plate/spoof-1.jpg',
      });
    expect(spoofRes.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .send({ estimated_grams: -10, estimated_kcal: -5, media_ref: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects unpurged ephemeral media with 400 EPHEMERAL_PURGE_REQUIRED', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .send({
        input_modality: 'voice_r10',
        locale_code: 'hi-IN',
        estimated_grams: 280,
        estimated_kcal: 410,
        log_latency_ms: 1900,
        ephemeral_media_purged: false,
        media_ref: 'ephemeral://voice/clip-unpurged.wav',
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EPHEMERAL_PURGE_REQUIRED');
  });

  it('supports POST idempotent replay, SHA-256 media_sha256 without leaking raw media_ref, and SLA breach detection', async () => {
    const { app } = buildTestApp();
    const rawMediaRef = 'ephemeral://plate/2026-12-19/secret-thali-001.jpg';
    const createRes = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f45-1')
      .send({
        input_modality: 'hybrid',
        locale_code: 'en-IN',
        estimated_grams: 450,
        estimated_kcal: 680,
        log_latency_ms: 3400,
        ephemeral_media_purged: true,
        media_ref: rawMediaRef,
        metadata: { dish_count: 3, media_ref: rawMediaRef },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.input_modality).toBe('hybrid');
    expect(createRes.body.item.status).toBe('logged');
    expect(createRes.body.item.media_sha256).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(JSON.stringify(createRes.body)).not.toContain(rawMediaRef);
    expect(createRes.body.item.media_ref).toBeUndefined();
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.multimodal_plate_photo_r10_voice_meal_log.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/multimodal-meal');

    const replayRes = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f45-1')
      .send({
        input_modality: 'plate_photo',
        locale_code: 'en-IN',
        estimated_grams: 450,
        estimated_kcal: 680,
        log_latency_ms: 3400,
        ephemeral_media_purged: true,
        media_ref: rawMediaRef,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);

    const breachRes = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .send({
        input_modality: 'plate_photo',
        locale_code: 'pa-IN',
        estimated_grams: 380,
        estimated_kcal: 610,
        log_latency_ms: 8250,
        ephemeral_media_purged: true,
        media_ref: 'ephemeral://plate/2026-12-19/slow-meal-002.jpg',
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces PATCH optimistic locking with 200 on valid version and 409 on stale version', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY)
      .send({
        input_modality: 'plate_photo',
        locale_code: 'en-IN',
        estimated_grams: 300,
        estimated_kcal: 490,
        log_latency_ms: 2500,
        ephemeral_media_purged: true,
        media_ref: 'ephemeral://plate/patch-1.jpg',
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/multimodal-meal/meals/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        estimated_grams: 340,
        estimated_kcal: 520,
        log_latency_ms: 2200,
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.estimated_grams).toBe(340);
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/multimodal-meal/meals/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        estimated_grams: 360,
      });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces DELETE soft-delete non-resurrection returning 404 on subsequent reads', async () => {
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
      .post('/api/v2/prod/multimodal-meal/meals')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        input_modality: 'voice_r10',
        locale_code: 'en-IN',
        estimated_grams: 220,
        estimated_kcal: 310,
        log_latency_ms: 1800,
        ephemeral_media_purged: true,
        media_ref: 'ephemeral://voice/del-1.wav',
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/multimodal-meal/meals/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDel = await request(app)
      .get(`/api/v2/prod/multimodal-meal/meals/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);

    const listAfterDel = await request(app)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('Authorization', `Bearer ${bearer}`);
    expect(listAfterDel.status).toBe(200);
    expect(listAfterDel.body.count).toBe(0);
  });

  it('enforces 429 rate limiting, 503 circuit breaker, degraded fallback, and SSE /stream', async () => {
    const { app, harness, resilience } = buildTestApp(3);

    const sseRes = await request(app)
      .get('/api/v2/prod/multimodal-meal/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: meal.snapshot');
    expect(sseRes.text).toContain('event: meal.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateApp } = buildTestApp(1);
    const okRes = await request(rateApp)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY);
    expect(okRes.status).toBe(200);
    const limitedRes = await request(rateApp)
      .get('/api/v2/prod/multimodal-meal/meals')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
