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
import { createF58BarbellFormRouter } from '../../routes/v2/f58BarbellFormRoutes.js';
import {
  F58BarbellFormRepository,
  type F58BarbellFormSessionRow,
  type F58LiftType,
} from '../../vision/barbell/f58BarbellFormRepository.js';

const TEST_SECRET =
  'test-batch12-f58-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111158';
const WRITE_KEY = 'sk_live_f58_write_key_001';

function createMockDbHarness() {
  const rows: F58BarbellFormSessionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f58-a',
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
        const row: F58BarbellFormSessionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          lift_type: String(params[2]) as F58LiftType,
          mean_bar_velocity_mps: Number(params[3]),
          bar_path_deviation_mm: Number(params[4]),
          tracking_fps: Number(params[5]),
          framing_confidence_pct: Number(params[6]),
          on_device_only: Boolean(params[7]),
          kinematics_digest: String(params[8]),
          status: String(params[9]),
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
        sql.includes(
          'UPDATE public.rj_sparky_fitness_barbell_form_sessions_f58'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          meanBarVelocityMps,
          barPathDeviationMm,
          trackingFps,
          framingConfidencePct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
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
        if (meanBarVelocityMps !== null) {
          found.mean_bar_velocity_mps = meanBarVelocityMps;
        }
        if (barPathDeviationMm !== null) {
          found.bar_path_deviation_mm = barPathDeviationMm;
        }
        if (trackingFps !== null) {
          found.tracking_fps = trackingFps;
        }
        if (framingConfidencePct !== null) {
          found.framing_confidence_pct = framingConfidencePct;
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
    '/api/v2/prod/barbell-form',
    createF58BarbellFormRouter({
      repository: new F58BarbellFormRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F58 Computer-Vision Barbell & Form Analyzer (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get('/api/v2/prod/barbell-form/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F58');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/barbell-form');
    expect(unauth.status).toBe(401);
  });

  it('rejects non-on-device processing and raw video uploads with ON_DEVICE_VIDEO_REQUIRED', async () => {
    const app = buildApp();
    const cloudAttempt = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'squat',
        mean_bar_velocity_mps: 0.72,
        bar_path_deviation_mm: 14,
        tracking_fps: 60,
        framing_confidence_pct: 92,
        on_device_only: false,
        raw_video_uploaded: false,
      });
    expect(cloudAttempt.status).toBe(400);
    expect(cloudAttempt.body.error.code).toBe('ON_DEVICE_VIDEO_REQUIRED');

    const rawUploadAttempt = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'deadlift',
        mean_bar_velocity_mps: 0.55,
        bar_path_deviation_mm: 18,
        tracking_fps: 60,
        framing_confidence_pct: 90,
        on_device_only: true,
        raw_video_uploaded: true,
      });
    expect(rawUploadAttempt.status).toBe(400);
    expect(rawUploadAttempt.body.error.code).toBe('ON_DEVICE_VIDEO_REQUIRED');
  });

  it('rejects low framing confidence (< 70%) with FRAMING_GUIDE_REQUIRED', async () => {
    const app = buildApp();
    const lowFraming = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'bench',
        mean_bar_velocity_mps: 0.48,
        bar_path_deviation_mm: 22,
        tracking_fps: 30,
        framing_confidence_pct: 69.9,
        on_device_only: true,
      });
    expect(lowFraming.status).toBe(400);
    expect(lowFraming.body.error.code).toBe('FRAMING_GUIDE_REQUIRED');
  });

  it('creates session with >=30fps SLA, SHA-256 kinematics_digest, and marks <30fps as sla_breach', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'squat',
        mean_bar_velocity_mps: 0.84,
        bar_path_deviation_mm: 11.5,
        tracking_fps: 60,
        framing_confidence_pct: 94,
        on_device_only: true,
      });
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('analyzed');
    expect(created.body.item.kinematics_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const breach = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'overhead_press',
        mean_bar_velocity_mps: 0.62,
        bar_path_deviation_mm: 25,
        tracking_fps: 24,
        framing_confidence_pct: 85,
        on_device_only: true,
      });
    expect(breach.status).toBe(201);
    expect(breach.body.sla_met).toBe(false);
    expect(breach.body.item.status).toBe('sla_breach');
  });

  it('replays duplicate POST requests with the same Idempotency-Key', async () => {
    const app = buildApp();
    const payload = {
      lift_type: 'deadlift',
      mean_bar_velocity_mps: 0.67,
      bar_path_deviation_mm: 9,
      tracking_fps: 30,
      framing_confidence_pct: 88,
      on_device_only: true,
    };

    const first = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f58-idem-1')
      .send(payload);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f58-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
  });

  it('enforces optimistic locking and returns 409 on stale expected_version', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'bench',
        mean_bar_velocity_mps: 0.52,
        bar_path_deviation_mm: 16,
        tracking_fps: 45,
        framing_confidence_pct: 91,
        on_device_only: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/barbell-form/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, mean_bar_velocity_mps: 0.58 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/barbell-form/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, mean_bar_velocity_mps: 0.61 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('prevents resurrection after soft delete and returns 404 on subsequent reads/updates', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY)
      .send({
        lift_type: 'squat',
        mean_bar_velocity_mps: 0.79,
        bar_path_deviation_mm: 12,
        tracking_fps: 60,
        framing_confidence_pct: 95,
        on_device_only: true,
      });
    const id = created.body.item.id as string;

    const del = await request(app)
      .delete(`/api/v2/prod/barbell-form/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);

    const afterDeleteGet = await request(app)
      .get(`/api/v2/prod/barbell-form/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDeleteGet.status).toBe(404);

    const afterDeletePatch = await request(app)
      .patch(`/api/v2/prod/barbell-form/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'needs_reframe' });
    expect(afterDeletePatch.status).toBe(404);
  });

  it('streams SSE snapshots and enforces per-tenant rate limiting (429)', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const app = buildApp(resilience);

    const sse = await request(app)
      .get('/api/v2/prod/barbell-form/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: barbell_form_sessions_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/barbell-form')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
