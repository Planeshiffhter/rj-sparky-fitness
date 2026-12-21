import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type F48EnduranceRaceRow,
  PgEnduranceRaceRepository,
} from '../../endurance/predictor/f48EnduranceRaceRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF48EnduranceRaceRouter } from '../../routes/v2/f48EnduranceRaceRoutes.js';

const TEST_SECRET =
  'test-batch10-f48-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111148';
const TENANT_B = '22222222-2222-4222-8222-222222222248';
const WRITE_KEY = 'sk_live_f48_write_key_001';

function createMockDbHarness() {
  const rows: F48EnduranceRaceRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f48-a',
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
          'FROM public.rj_sparky_fitness_endurance_race_models_f48'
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
          'INSERT INTO public.rj_sparky_fitness_endurance_race_models_f48'
        )
      ) {
        const now = new Date().toISOString();
        const row: F48EnduranceRaceRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          race_distance: String(
            params[2]
          ) as F48EnduranceRaceRow['race_distance'],
          trimp_score: Number(params[3]),
          trimp_source: String(
            params[4]
          ) as F48EnduranceRaceRow['trimp_source'],
          ctl_score: Number(params[5]),
          atl_score: Number(params[6]),
          tsb_score: Number(params[7]),
          predicted_finish_sec: Number(params[8]),
          prediction_error_pct: Number(params[9]),
          gps_privacy_zone_radius_m: Number(params[10]),
          route_digest: String(params[11]),
          status: String(params[12]) as F48EnduranceRaceRow['status'],
          version: 1,
          payload_json: JSON.parse(String(params[13])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[14]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_endurance_race_models_f48'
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
          'FROM public.rj_sparky_fitness_endurance_race_models_f48'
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
          'UPDATE public.rj_sparky_fitness_endurance_race_models_f48'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          finishSec,
          errPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          F48EnduranceRaceRow['status'] | null,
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
        if (finishSec !== null) target.predicted_finish_sec = finishSec;
        if (errPct !== null) target.prediction_error_pct = errPct;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_endurance_race_models_f48'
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
    rows,
    authDb,
    clientFactory,
    triggerNextFailure: () => {
      failNextQuery = true;
    },
  };
}

function buildTestApp(maxTokens = 100) {
  const harness = createMockDbHarness();
  const repo = new PgEnduranceRaceRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/endurance-race',
    createF48EnduranceRaceRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F48 Endurance CTL/ATL & Race Predictor', () => {
  it('rejects unauthenticated requests (401) and cross-tenant spoofing (403)', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/endurance-race')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({ trimp_score: 110 });
    expect(spoofed.status).toBe(403);
  });

  it('returns 400 GPS_PRIVACY_ZONE_REQUIRED for outdoor runs with radius < 200m', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({
        race_distance: 'half_marathon',
        trimp_score: 140,
        is_indoor_run: false,
        gps_privacy_zone_radius_m: 150,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('GPS_PRIVACY_ZONE_REQUIRED');
  });

  it('creates model (201) with Banister CTL/ATL/TSB, SHA-256 route_digest, and never persists raw_route_gpx', async () => {
    const { app, harness } = buildTestApp();
    const rawGpx =
      '<gpx><trk><trkseg><trkpt lat="30.9" lon="75.8"/></trkseg></trk></gpx>';
    const expectedDigest = createHash('sha256')
      .update(rawGpx, 'utf8')
      .digest('hex');

    const res = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({
        race_distance: '10k',
        trimp_score: 120,
        prior_ctl_score: 50,
        prior_atl_score: 60,
        prediction_error_pct: 1.5,
        is_indoor_run: false,
        gps_privacy_zone_radius_m: 300,
        raw_route_gpx: rawGpx,
        metadata: { source: 'garmin', raw_route_gpx: rawGpx },
      });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.sla_met).toBe(true);
    expect(res.body.item.status).toBe('calibrated');
    expect(res.body.item.trimp_source).toBe('gps_pace');
    // 50 + (120 - 50)/42 = 51.67, 60 + (120 - 60)/7 = 68.57, tsb = -16.9
    expect(res.body.item.ctl_score).toBe(51.67);
    expect(res.body.item.atl_score).toBe(68.57);
    expect(res.body.item.tsb_score).toBe(-16.9);
    expect(res.body.item.route_digest).toBe(expectedDigest);
    expect(res.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.event.specversion).toBe('1.0');
    expect(JSON.stringify(res.body.item)).not.toContain('<gpx>');
    expect(JSON.stringify(harness.rows[0])).not.toContain('<gpx>');
    expect(res.body.item.payload_json).not.toHaveProperty('raw_route_gpx');
  });

  it('uses HR-TRIMP fallback for indoor runs and flags SLA breach when error >= 3%', async () => {
    const { app } = buildTestApp();
    const indoor = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({
        race_distance: '5k',
        trimp_score: 85,
        is_indoor_run: true,
        gps_privacy_zone_radius_m: 0,
        prediction_error_pct: 2.1,
      });
    expect(indoor.status).toBe(201);
    expect(indoor.body.item.trimp_source).toBe('hr_trimp_fallback');
    expect(indoor.body.item.status).toBe('indoor_fallback');
    expect(indoor.body.sla_met).toBe(true);

    const breach = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({
        race_distance: 'marathon',
        trimp_score: 200,
        is_indoor_run: true,
        gps_privacy_zone_radius_m: 0,
        prediction_error_pct: 3.4,
      });
    expect(breach.status).toBe(201);
    expect(breach.body.item.trimp_source).toBe('hr_trimp_fallback');
    expect(breach.body.item.status).toBe('sla_breach');
    expect(breach.body.sla_met).toBe(false);
  });

  it('replays Idempotency-Key without creating duplicate rows', async () => {
    const { app, harness } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f48-1')
      .send({
        race_distance: '10k',
        trimp_score: 95,
        gps_privacy_zone_radius_m: 250,
      });
    expect(first.status).toBe(201);
    expect(first.body.idempotent_replay).toBe(false);

    const replay = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f48-1')
      .send({
        race_distance: '10k',
        trimp_score: 95,
        gps_privacy_zone_radius_m: 250,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
    expect(harness.rows.length).toBe(1);
  });

  it('enforces optimistic locking (409) on concurrent PATCH updates', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({ race_distance: 'half_marathon', trimp_score: 130 });
    const id = created.body.item.id;

    const updated = await request(app)
      .patch(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, predicted_finish_sec: 6420 });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, predicted_finish_sec: 6300 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('prevents resurrection after soft delete (404)', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY)
      .send({ race_distance: '5k', trimp_score: 70 });
    const id = created.body.item.id;

    const del = await request(app)
      .delete(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
    expect(del.body.event.specversion).toBe('1.0');

    const getGone = await request(app)
      .get(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getGone.status).toBe(404);

    const patchGone = await request(app)
      .patch(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, predicted_finish_sec: 1400 });
    expect(patchGone.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/endurance-race/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('serves SSE GET /stream and enforces 429 rate limit and 503 circuit breaker', async () => {
    const { app } = buildTestApp(2);
    const r1 = await request(app)
      .get('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY);
    expect(r1.status).toBe(200);

    const r2 = await request(app)
      .get('/api/v2/prod/endurance-race/stream')
      .set('x-api-key', WRITE_KEY);
    expect(r2.status).toBe(200);
    expect(r2.text).toContain('event: endurance_race_snapshot');

    const r3 = await request(app)
      .get('/api/v2/prod/endurance-race')
      .set('x-api-key', WRITE_KEY);
    expect(r3.status).toBe(429);

    const { app: cbApp, harness: cbHarness } = buildTestApp(100);
    const token = signHmacToken(
      {
        sub: TENANT_B,
        tenantId: TENANT_B,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      TEST_SECRET
    );
    for (let i = 0; i < 5; i += 1) {
      cbHarness.triggerNextFailure();
      const deg = await request(cbApp)
        .get('/api/v2/prod/endurance-race')
        .set('Authorization', `Bearer ${token}`);
      expect(deg.status).toBe(200);
      expect(deg.body.degraded_fallback_used).toBe(true);
    }
    const open = await request(cbApp)
      .get('/api/v2/prod/endurance-race')
      .set('Authorization', `Bearer ${token}`);
    expect(open.status).toBe(503);
    expect(open.body.error.code).toBe('CIRCUIT_OPEN');
  });
});
