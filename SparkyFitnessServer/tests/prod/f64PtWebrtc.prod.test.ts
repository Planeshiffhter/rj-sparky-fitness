import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F64MediaMode,
  F64PtWebrtcRepository,
  type F64PtWebrtcSessionRow,
  type F64SessionStatus,
} from '../../coaching/webrtc/f64PtWebrtcRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF64PtWebrtcRouter } from '../../routes/v2/f64PtWebrtcRoutes.js';

const TEST_SECRET =
  'test-batch13-f64-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111164';
const WRITE_KEY = 'sk_live_f64_write_key_001';

function createMockDbHarness() {
  const rows: F64PtWebrtcSessionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f64-a',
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
        const row: F64PtWebrtcSessionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          room_code: String(params[2]),
          media_mode: String(params[3]) as F64MediaMode,
          bandwidth_kbps: Number(params[4]),
          coach_adoption_pct: Number(params[5]),
          e2ee_consent_granted: Boolean(params[6]),
          r38_notes_enabled: Boolean(params[7]),
          session_digest: String(params[8]),
          room_token_hmac: String(params[9]),
          status: String(params[10]) as F64SessionStatus,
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
        sql.includes('UPDATE public.rj_sparky_fitness_pt_webrtc_sessions_f64')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          mediaMode,
          bandwidthKbps,
          coachAdoptionPct,
          r38NotesEnabled,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          F64MediaMode | null,
          number | null,
          number | null,
          boolean | null,
          F64SessionStatus | null,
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
        if (mediaMode !== null) found.media_mode = mediaMode;
        if (bandwidthKbps !== null) found.bandwidth_kbps = bandwidthKbps;
        if (coachAdoptionPct !== null) {
          found.coach_adoption_pct = coachAdoptionPct;
        }
        if (r38NotesEnabled !== null) {
          found.r38_notes_enabled = r38NotesEnabled;
        }
        if (status !== null) found.status = status;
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
    '/api/v2/prod/pt-webrtc-checkins',
    createF64PtWebrtcRouter({
      repository: new F64PtWebrtcRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F64 Live Video PT Check-Ins via R27 WebRTC (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/pt-webrtc-checkins/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F64');
    expect(health.body.schema).toBe('coaching.pt_webrtc_sessions.v1');
    expect(health.body.sla_target).toBe('>= 40% coach adoption');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/pt-webrtc-checkins');
    expect(unauth.status).toBe(401);
  });

  it('enforces explicit E2EE consent (400 E2EE_CONSENT_REQUIRED)', async () => {
    const app = buildApp();
    const denied = await request(app)
      .post('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY)
      .send({
        room_code: 'pt-room-no-consent',
        media_mode: 'video_hd',
        bandwidth_kbps: 1200,
        coach_adoption_pct: 48,
        e2ee_consent_granted: false,
      });
    expect(denied.status).toBe(400);
    expect(denied.body.error.code).toBe('E2EE_CONSENT_REQUIRED');
  });

  it('creates HD video WebRTC session with SHA-256 digest & HMAC token and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      room_code: 'pt-room-hd-001',
      media_mode: 'video_hd',
      bandwidth_kbps: 1500,
      coach_adoption_pct: 45,
      e2ee_consent_granted: true,
      r38_notes_enabled: true,
      metadata: { coach_id: 'coach-42' },
    };

    const created = await request(app)
      .post('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f64-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.media_mode).toBe('video_hd');
    expect(created.body.item.status).toBe('active');
    expect(created.body.item.session_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.room_token_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.pt_webrtc_checkins.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f64-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('auto-switches to audio_first_fallback when bandwidth_kbps < 250', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY)
      .send({
        room_code: 'pt-room-low-bw-001',
        media_mode: 'video_hd',
        bandwidth_kbps: 180,
        coach_adoption_pct: 42,
        e2ee_consent_granted: true,
        r38_notes_enabled: false,
      });
    expect(res.status).toBe(201);
    expect(res.body.item.media_mode).toBe('audio_first_fallback');
    expect(res.body.item.status).toBe('audio_fallback');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY)
      .send({
        room_code: 'pt-room-lock-001',
        media_mode: 'video_hd',
        bandwidth_kbps: 900,
        coach_adoption_pct: 50,
        e2ee_consent_granted: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/pt-webrtc-checkins/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, bandwidth_kbps: 200 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.item.media_mode).toBe('audio_first_fallback');
    expect(okPatch.body.item.status).toBe('audio_fallback');

    const conflict = await request(app)
      .patch(`/api/v2/prod/pt-webrtc-checkins/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'ended' });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/pt-webrtc-checkins/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/pt-webrtc-checkins/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelete.status).toBe(404);
  });

  it('enforces per-tenant rate limiting (429) and streams SSE snapshots', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const app = buildApp(resilience);

    const sse = await request(app)
      .get('/api/v2/prod/pt-webrtc-checkins/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: pt_webrtc_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/pt-webrtc-checkins')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
