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
  F53HealthspanRepository,
  type F53HealthspanScoreRow,
  F53_WELLNESS_DISCLAIMER,
  computeHealthspanMetrics,
} from '../../longevity/healthspan/f53HealthspanRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF53HealthspanRouter } from '../../routes/v2/f53HealthspanRoutes.js';

const TEST_SECRET =
  'test-batch11-f53-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111153';
const WRITE_KEY = 'sk_live_f53_write_key_001';

function createMockDbHarness(options?: { failList?: boolean }) {
  const rows: F53HealthspanScoreRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f53-a',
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
        const row: F53HealthspanScoreRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          vo2max_ml_kg_min: Number(params[2]),
          hrv_ms: Number(params[3]),
          sleep_hours: Number(params[4]),
          strength_index: Number(params[5]),
          pace_of_aging: Number(params[6]),
          healthspan_score: Number(params[7]),
          monthly_view_rate_pct: Number(params[8]),
          peer_reviewed_formula_ref: String(params[9]),
          wellness_disclaimer: String(
            params[10]
          ) as 'non_diagnostic_wellness_only',
          longevity_digest: String(params[11]),
          status: String(params[12]),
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
        return { rows: [row] as unknown as Record<string, unknown>[] };
      }
      if (
        sql.includes('SELECT * FROM') &&
        sql.includes('WHERE id = $1') &&
        sql.includes('version = $3')
      ) {
        const [id, tenantId, expectedVersion] = params as [
          string,
          string,
          number,
        ];
        const found = rows.filter(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        return { rows: found as unknown as Record<string, unknown>[] };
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
        if (options?.failList) {
          throw new Error('simulated pg pool failure');
        }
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
        sql.includes('UPDATE public.rj_sparky_fitness_healthspan_scores_f53')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          vo2maxMlKgMin,
          hrvMs,
          sleepHours,
          strengthIndex,
          paceOfAging,
          healthspanScore,
          monthlyViewRatePct,
          peerReviewedFormulaRef,
          wellnessDisclaimer,
          longevityDigest,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          string,
          'non_diagnostic_wellness_only',
          string,
          string,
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
        found.vo2max_ml_kg_min = vo2maxMlKgMin;
        found.hrv_ms = hrvMs;
        found.sleep_hours = sleepHours;
        found.strength_index = strengthIndex;
        found.pace_of_aging = paceOfAging;
        found.healthspan_score = healthspanScore;
        found.monthly_view_rate_pct = monthlyViewRatePct;
        found.peer_reviewed_formula_ref = peerReviewedFormulaRef;
        found.wellness_disclaimer = wellnessDisclaimer;
        found.longevity_digest = longevityDigest;
        found.status = status;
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

function buildApp(options?: {
  resilience?: TenantResilienceController;
  failList?: boolean;
}) {
  const { authDb, clientFactory } = createMockDbHarness({
    failList: options?.failList,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/healthspan-scores',
    createF53HealthspanRouter({
      repository: new F53HealthspanRepository(clientFactory),
      resilience: options?.resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F53 Healthspan & Biological Pace-of-Aging Score (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz with no-store', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/healthspan-scores/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F53');
    expect(health.body.wellness_disclaimer).toBe(F53_WELLNESS_DISCLAIMER);
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/healthspan-scores');
    expect(unauth.status).toBe(401);
  });

  it('rejects requests missing or with blank peer_reviewed_formula_ref (400 FORMULA_CITATION_REQUIRED)', async () => {
    const app = buildApp();
    const missing = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        vo2max_ml_kg_min: 48.5,
        hrv_ms: 68,
        sleep_hours: 7.8,
        strength_index: 82,
        monthly_view_rate_pct: 90,
      });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('FORMULA_CITATION_REQUIRED');

    const blank = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        vo2max_ml_kg_min: 48.5,
        hrv_ms: 68,
        sleep_hours: 7.8,
        strength_index: 82,
        monthly_view_rate_pct: 90,
        peer_reviewed_formula_ref: '   ',
      });
    expect(blank.status).toBe(400);
    expect(blank.body.error.code).toBe('FORMULA_CITATION_REQUIRED');
  });

  it('creates score with deterministic pace_of_aging, healthspan_score, disclaimer, SHA-256 digest, SLA flag, and CloudEvent', async () => {
    const app = buildApp();
    const input = {
      vo2max_ml_kg_min: 52.0,
      hrv_ms: 75,
      sleep_hours: 8.0,
      strength_index: 85,
      monthly_view_rate_pct: 88,
      peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
    };
    const expected = computeHealthspanMetrics({
      vo2maxMlKgMin: input.vo2max_ml_kg_min,
      hrvMs: input.hrv_ms,
      sleepHours: input.sleep_hours,
      strengthIndex: input.strength_index,
    });

    const created = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send(input);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('computed');
    expect(created.body.item.healthspan_score).toBe(expected.healthspanScore);
    expect(created.body.item.pace_of_aging).toBe(expected.paceOfAging);
    expect(created.body.item.wellness_disclaimer).toBe(F53_WELLNESS_DISCLAIMER);
    expect(created.body.item.longevity_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
  });

  it('marks status as sla_breach when monthly_view_rate_pct is below 80%', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        vo2max_ml_kg_min: 40,
        hrv_ms: 50,
        sleep_hours: 6.5,
        strength_index: 60,
        monthly_view_rate_pct: 64,
        peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
      });
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(false);
    expect(created.body.item.status).toBe('sla_breach');
  });

  it('replays duplicate Idempotency-Key requests with 200 and same record id', async () => {
    const app = buildApp();
    const payload = {
      vo2max_ml_kg_min: 49,
      hrv_ms: 70,
      sleep_hours: 7.5,
      strength_index: 78,
      monthly_view_rate_pct: 84,
      peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
    };

    const first = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f53-idem-1')
      .send(payload);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f53-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
  });

  it('enforces optimistic locking (409 VERSION_CONFLICT) on stale expected_version', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        vo2max_ml_kg_min: 44,
        hrv_ms: 60,
        sleep_hours: 7.0,
        strength_index: 70,
        monthly_view_rate_pct: 80,
        peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, vo2max_ml_kg_min: 50 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, vo2max_ml_kg_min: 55 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('prevents resurrection after soft delete (404 on GET, PATCH, and DELETE)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY)
      .send({
        vo2max_ml_kg_min: 45,
        hrv_ms: 62,
        sleep_hours: 7.5,
        strength_index: 74,
        monthly_view_rate_pct: 82,
        peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
      });
    const id = created.body.item.id as string;

    const del = await request(app)
      .delete(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);

    const getAfter = await request(app)
      .get(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, vo2max_ml_kg_min: 46 });
    expect(patchAfter.status).toBe(404);

    const delAfter = await request(app)
      .delete(`/api/v2/prod/healthspan-scores/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAfter.status).toBe(404);
  });

  it('enforces 429 rate limit, degraded fallback mode on DB failure, and GET /stream SSE', async () => {
    const degradedApp = buildApp({ failList: true });
    const degraded = await request(degradedApp)
      .get('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY);
    expect(degraded.status).toBe(200);
    expect(degraded.body.degraded_fallback_used).toBe(true);
    expect(degraded.body.status).toBe('degraded');

    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const app = buildApp({ resilience });

    const sse = await request(app)
      .get('/api/v2/prod/healthspan-scores/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: healthspan_score_snapshot');

    const ok = await request(app)
      .get('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY);
    expect(ok.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/healthspan-scores')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
