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
  type F73CoachMarketplaceRow,
  F73CoachMarketplaceRepository,
} from '../../marketplace/coaches/f73CoachMarketplaceRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF73CoachMarketplaceRouter } from '../../routes/v2/f73CoachMarketplaceRoutes.js';

const TEST_SECRET =
  'test-batch15-f73-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111173';
const WRITE_KEY = 'sk_live_f73_write_key_001';

function createMockDbHarness() {
  const rows: F73CoachMarketplaceRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f73-a',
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
        const row: F73CoachMarketplaceRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          program_title: String(params[2]),
          r19_cert_verified: Boolean(params[3]),
          coach_rating_score: Number(params[4]),
          program_price_cents: Number(params[5]),
          platform_take_cents: Number(params[6]),
          annualized_gmv_usd: Number(params[7]),
          program_digest: String(params[8]),
          payout_hmac: String(params[9]),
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
        sql.includes('UPDATE public.rj_sparky_fitness_coach_marketplace_f73')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          coachRatingScore,
          programPriceCents,
          platformTakeCents,
          annualizedGmvUsd,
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
        if (coachRatingScore !== null) {
          found.coach_rating_score = coachRatingScore;
        }
        if (programPriceCents !== null) {
          found.program_price_cents = programPriceCents;
        }
        if (platformTakeCents !== null) {
          found.platform_take_cents = platformTakeCents;
        }
        if (annualizedGmvUsd !== null) {
          found.annualized_gmv_usd = annualizedGmvUsd;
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
    '/api/v2/prod/coach-marketplace',
    createF73CoachMarketplaceRouter({
      repository: new F73CoachMarketplaceRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F73 Coach Marketplace & Verified Program Store (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/coach-marketplace/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F73');
    expect(health.body.take_rate_pct).toBe(15);
    expect(health.body.sla_target).toBe('$2M annualized GMV');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/coach-marketplace');
    expect(unauth.status).toBe(401);
  });

  it('rejects unverified R19 cert (403) and coach rating below 4.0 (400)', async () => {
    const app = buildApp();
    const noCert = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        program_title: 'Strength Foundations',
        r19_cert_verified: false,
        coach_rating_score: 4.8,
        program_price_cents: 10000,
      });
    expect(noCert.status).toBe(403);
    expect(noCert.body.error.code).toBe('R19_CERT_REQUIRED');

    const lowRating = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        program_title: 'Strength Foundations',
        r19_cert_verified: true,
        coach_rating_score: 3.9,
        program_price_cents: 10000,
      });
    expect(lowRating.status).toBe(400);
    expect(lowRating.body.error.code).toBe('COACH_RATING_GATE_FAILED');
  });

  it('creates program with 15% take-rate, SHA-256 digest, HMAC-SHA256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      program_title: 'Hypertrophy Block 12W',
      r19_cert_verified: true,
      coach_rating_score: 4.9,
      program_price_cents: 19900,
      annualized_gmv_usd: 2500000,
    };

    const created = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f73-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.platform_take_cents).toBe(
      Math.round(19900 * 0.15)
    );
    expect(created.body.item.status).toBe('published');
    expect(created.body.item.program_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.payout_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.coach_marketplace_store.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f73-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when annualized_gmv_usd is below 2000000', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        program_title: 'Mobility Reset',
        r19_cert_verified: true,
        coach_rating_score: 4.5,
        program_price_cents: 5000,
        annualized_gmv_usd: 1500000,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        program_title: 'Endurance Base',
        r19_cert_verified: true,
        coach_rating_score: 4.7,
        program_price_cents: 12000,
        annualized_gmv_usd: 2200000,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/coach-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, program_price_cents: 15000 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.item.platform_take_cents).toBe(2250);

    const conflict = await request(app)
      .patch(`/api/v2/prod/coach-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, program_price_cents: 18000 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/coach-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/coach-marketplace/${id}`)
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
      .get('/api/v2/prod/coach-marketplace/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: coach_marketplace_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/coach-marketplace')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
