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
} from '../../middleware/prodAuthGuard.js';
import { createF57VoiceGymRouter } from '../../routes/v2/f57VoiceGymRoutes.js';
import {
  F57VoiceGymRepository,
  type F57VoiceGymSessionRow,
} from '../../voice/gym/f57VoiceGymRepository.js';

const TEST_SECRET =
  'test-batch12-f57-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111157';
const WRITE_KEY = 'sk_live_f57_write_key_001';

function createMockDbHarness() {
  const rows: F57VoiceGymSessionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f57-a',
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

  const clientFactory = async (): Promise<DbClientLike> => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT * FROM') && sql.includes('idempotency_key')) {
        const [tenantId, idem] = params as [string, string];
        const found = rows.filter(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === idem &&
            r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('INSERT INTO')) {
        const now = new Date().toISOString();
        const row: F57VoiceGymSessionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          locale_code: String(params[2]),
          exercise_name: String(params[3]),
          logged_reps: Number(params[4]),
          logged_weight_kg: Number(params[5]),
          voice_log_latency_ms: Number(params[6]),
          vad_noise_gate_enabled: Boolean(params[7]),
          ephemeral_audio_purged: Boolean(params[8]),
          audio_session_digest: String(params[9]),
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
        return { rows: [row] as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('SELECT * FROM') && sql.includes('WHERE id = $1')) {
        const [id, tenantId] = params as [string, string];
        const found = rows.filter(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (
        sql.includes('SELECT * FROM') &&
        sql.includes('ORDER BY created_at')
      ) {
        const [tenantId, limit] = params as [string, number];
        const found = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice(0, limit);
        return { rows: found as unknown as Record<string, unknown>[] };
      }
      if (sql.includes('SET deleted_at = NOW()')) {
        const [id, tenantId] = params as [string, string];
        const found = rows.find(
          (r) =>
            r.id === id && r.tenant_id === tenantId && r.deleted_at === null
        );
        if (!found) return { rows: [] };
        found.deleted_at = new Date().toISOString();
        found.status = 'deleted';
        return { rows: [{ id: found.id }] };
      }
      if (
        sql.includes('UPDATE public.rj_sparky_fitness_voice_gym_sessions_f57')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          loggedReps,
          loggedWeightKg,
          voiceLogLatencyMs,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          number | null,
          string | null,
          string,
        ];
        const found = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!found) return { rows: [] };
        if (loggedReps !== null) {
          found.logged_reps = loggedReps;
        }
        if (loggedWeightKg !== null) {
          found.logged_weight_kg = loggedWeightKg;
        }
        if (voiceLogLatencyMs !== null) {
          found.voice_log_latency_ms = voiceLogLatencyMs;
        }
        if (status !== null) {
          found.status = status;
        }
        found.audit_checksum = checksum;
        found.version += 1;
        found.updated_at = new Date().toISOString();
        return { rows: [found] as unknown as Record<string, unknown>[] };
      }
      return { rows: [] };
    },
    release: () => undefined,
  });

  return { authDb, clientFactory };
}

function buildApp(resilience?: TenantResilienceController) {
  const { authDb, clientFactory } = createMockDbHarness();
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/voice-gym',
    createF57VoiceGymRouter({
      repository: new F57VoiceGymRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F57 Hands-Free Voice Gym Coach (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get('/api/v2/prod/voice-gym/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F57');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/voice-gym');
    expect(unauth.status).toBe(401);
  });

  it('rejects unpurged audio streams with 400 EPHEMERAL_AUDIO_REQUIRED', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'en-US',
        exercise_name: 'Barbell Squat',
        logged_reps: 8,
        logged_weight_kg: 100,
        voice_log_latency_ms: 420,
        vad_noise_gate_enabled: true,
        ephemeral_audio_purged: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EPHEMERAL_AUDIO_REQUIRED');
  });

  it('rejects sessions without R10 VAD noise gate with 400 VAD_FILTER_REQUIRED', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'en-US',
        exercise_name: 'Deadlift',
        logged_reps: 5,
        logged_weight_kg: 140,
        voice_log_latency_ms: 380,
        vad_noise_gate_enabled: false,
        ephemeral_audio_purged: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VAD_FILTER_REQUIRED');
  });

  it('creates voice gym session with <700ms SLA and SHA-256 audio_session_digest without persisting raw_audio_b64', async () => {
    const app = buildApp();
    const rawAudioSample =
      'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    const created = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'hi-IN',
        exercise_name: 'Bench Press',
        logged_reps: 10,
        logged_weight_kg: 80,
        voice_log_latency_ms: 510,
        vad_noise_gate_enabled: true,
        ephemeral_audio_purged: true,
        raw_audio_b64: rawAudioSample,
        metadata: { gym_noise_db: 78, raw_audio_b64: rawAudioSample },
      });
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('logged');
    expect(created.body.item.audio_session_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(JSON.stringify(created.body.item)).not.toContain('raw_audio_b64');
    expect(JSON.stringify(created.body.item)).not.toContain(rawAudioSample);
  });

  it('replays duplicate Idempotency-Key requests without creating a second session', async () => {
    const app = buildApp();
    const payload = {
      locale_code: 'en-US',
      exercise_name: 'Overhead Press',
      logged_reps: 6,
      logged_weight_kg: 55,
      voice_log_latency_ms: 750,
      vad_noise_gate_enabled: true,
      ephemeral_audio_purged: true,
    };

    const first = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f57-idem-1')
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.sla_met).toBe(false);
    expect(first.body.item.status).toBe('sla_breach');

    const replay = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f57-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
  });

  it('enforces optimistic locking and returns 409 on version conflict', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'en-GB',
        exercise_name: 'Pull Up',
        logged_reps: 12,
        logged_weight_kg: 0,
        voice_log_latency_ms: 320,
        vad_noise_gate_enabled: true,
        ephemeral_audio_purged: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/voice-gym/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, logged_reps: 14 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/voice-gym/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, logged_reps: 15 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('soft deletes session and returns 404 for non-resurrection reads', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'en-US',
        exercise_name: 'Romanian Deadlift',
        logged_reps: 10,
        logged_weight_kg: 90,
        voice_log_latency_ms: 410,
        vad_noise_gate_enabled: true,
        ephemeral_audio_purged: true,
      });
    const id = created.body.item.id as string;

    const del = await request(app)
      .delete(`/api/v2/prod/voice-gym/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
    expect(del.body.event.specversion).toBe('1.0');

    const afterDelete = await request(app)
      .get(`/api/v2/prod/voice-gym/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelete.status).toBe(404);
  });

  it('streams SSE snapshots on GET /stream and enforces 429 per-tenant rate limiting', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const app = buildApp(resilience);

    const sse = await request(app)
      .get('/api/v2/prod/voice-gym/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: voice_gym_session_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/voice-gym')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
