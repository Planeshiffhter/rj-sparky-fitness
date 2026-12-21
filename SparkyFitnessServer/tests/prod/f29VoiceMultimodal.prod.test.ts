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
import { createF29VoiceMultimodalRouter } from '../../routes/v2/f29VoiceMultimodalRoutes.js';
import {
  type F29AudioCodec,
  type F29AudioMediaSessionRow,
  type F29SessionStatus,
  F29VoiceMultimodalRepository,
} from '../../voice/multimodal/f29VoiceMultimodalRepository.js';

const TEST_SECRET =
  'test-batch6-f29-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111129';
const TENANT_B = '22222222-2222-4222-8222-222222222229';
const WRITE_KEY = 'sk_live_f29_write_key_001';

function createMockDbHarness() {
  const rows: F29AudioMediaSessionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f29-a',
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
          'FROM public.rj_sparky_fitness_audio_media_sessions_f29'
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
          'INSERT INTO public.rj_sparky_fitness_audio_media_sessions_f29'
        )
      ) {
        const now = new Date().toISOString();
        const row: F29AudioMediaSessionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          locale_code: String(params[2]),
          codec: String(params[3]) as F29AudioCodec,
          vad_confidence: Number(params[4]),
          ttfa_ms: Number(params[5]),
          audio_manifest_sha256: String(params[6]),
          status: String(params[7]) as F29SessionStatus,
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
        sql.includes(
          'FROM public.rj_sparky_fitness_audio_media_sessions_f29'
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
          'FROM public.rj_sparky_fitness_audio_media_sessions_f29'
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
          'UPDATE public.rj_sparky_fitness_audio_media_sessions_f29'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          localeCode,
          codec,
          vadConfidence,
          ttfaMs,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          F29AudioCodec | null,
          number | null,
          number | null,
          F29SessionStatus | null,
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
        if (localeCode !== null) target.locale_code = localeCode;
        if (codec !== null) target.codec = codec;
        if (vadConfidence !== null) target.vad_confidence = vadConfidence;
        if (ttfaMs !== null) target.ttfa_ms = ttfaMs;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_audio_media_sessions_f29'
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
  const repo = new F29VoiceMultimodalRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/voice-multimodal',
    createF29VoiceMultimodalRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F29 Multilingual TTS & Voice Command Mode', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/voice-multimodal/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F29');
    expect(res.body.sla_target).toBe('TTFA < 220ms streaming SLA');
  });

  it('rejects unauthenticated requests with 401 even when spoofed headers are sent', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v2/prod/voice-multimodal/sessions')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(res.status).toBe(401);
  });

  it('rejects authenticated requests with spoofed mismatched x-tenant-id header with 403', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        locale_code: 'hi-IN',
        codec: 'opus',
        vad_confidence: 96,
        ttfa_ms: 140,
      });
    expect(res.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        codec: 'mp3',
        vad_confidence: 150,
        ttfa_ms: -5,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates session with < 220ms TTFA SLA, SHA-256 digests, idempotency replay (200), and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f29-1')
      .send({
        locale_code: 'es-ES',
        codec: 'opus',
        vad_confidence: 97,
        ttfa_ms: 165,
        metadata: { voice_profile: 'coach_warm_v2' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('streaming');
    expect(createRes.body.item.audio_manifest_sha256).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f29-1')
      .send({
        locale_code: 'es-ES',
        codec: 'opus',
        vad_confidence: 97,
        ttfa_ms: 165,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('lists sessions and fetches individual session by ID (200) and marks >= 220ms TTFA as sla_breach', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'ja-JP',
        codec: 'pcm16',
        vad_confidence: 88,
        ttfa_ms: 245,
      });
    expect(created.status).toBe(201);
    expect(created.body.item.status).toBe('sla_breach');
    expect(created.body.sla_met).toBe(false);

    const listRes = await request(app)
      .get('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const id = created.body.item.id as string;
    const getRes = await request(app)
      .get(`/api/v2/prod/voice-multimodal/sessions/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);
    expect(getRes.body.sla_met).toBe(false);

    const missingRes = await request(app)
      .get(`/api/v2/prod/voice-multimodal/sessions/${randomUUID()}`)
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
      .post('/api/v2/prod/voice-multimodal/sessions')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        locale_code: 'fr-FR',
        codec: 'opus',
        vad_confidence: 92,
        ttfa_ms: 190,
      });
    const id = created.body.item.id as string;
    expect(created.body.item.status).toBe('streaming');

    const sseRes = await request(app)
      .get(`/api/v2/prod/voice-multimodal/sessions/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: voice.session');
    expect(sseRes.text).toContain('event: voice.done');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/voice-multimodal/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        ttfa_ms: 145,
        status: 'completed',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('completed');
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/voice-multimodal/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, ttfa_ms: 120 });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/voice-multimodal/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDel = await request(app)
      .get(`/api/v2/prod/voice-multimodal/sessions/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting and degraded fallback / 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const limitedRes = await request(app)
      .get('/api/v2/prod/voice-multimodal/sessions')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
