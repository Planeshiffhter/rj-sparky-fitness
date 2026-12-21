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
  type F63LedgerStatus,
  type F63RewardChannel,
  type F63WellnessStipendLedgerRow,
  F63WellnessStipendRepository,
} from '../../marketplace/stipend/f63WellnessStipendRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF63WellnessStipendRouter } from '../../routes/v2/f63WellnessStipendRoutes.js';

const TEST_SECRET =
  'test-batch13-f63-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111163';
const WRITE_KEY = 'sk_live_f63_write_key_001';

function createMockDbHarness() {
  const rows: F63WellnessStipendLedgerRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f63-a',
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
        const row: F63WellnessStipendLedgerRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          reward_channel: String(params[2]) as F63RewardChannel,
          points_redeemed: Number(params[3]),
          gmv_cents: Number(params[4]),
          platform_fee_cents: Number(params[5]),
          reward_redemption_pct: Number(params[6]),
          wearable_verified: Boolean(params[7]),
          fraud_check_passed: Boolean(params[8]),
          ledger_digest: String(params[9]),
          webhook_hmac: String(params[10]),
          status: String(params[11]) as F63LedgerStatus,
          version: 1,
          payload_json: JSON.parse(String(params[12])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[13]),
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
          'UPDATE public.rj_sparky_fitness_wellness_stipend_ledger_f63'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          rewardRedemptionPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          F63LedgerStatus | null,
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
        if (rewardRedemptionPct !== null) {
          found.reward_redemption_pct = rewardRedemptionPct;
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
    '/api/v2/prod/wellness-stipend-marketplace',
    createF63WellnessStipendRouter({
      repository: new F63WellnessStipendRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F63 Wellness Stipend & Incentive Marketplace (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/wellness-stipend-marketplace/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F63');
    expect(health.body.gmv_take_rate_pct).toBe(5);
    expect(health.body.sla_target).toBe('>= 70% reward redemption');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/wellness-stipend-marketplace'
    );
    expect(unauth.status).toBe(401);
  });

  it('enforces wearable verification (400 WEARABLE_VERIFICATION_REQUIRED) and fraud check (403 FRAUD_CHECK_FAILED)', async () => {
    const app = buildApp();
    const unverified = await request(app)
      .post('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        reward_channel: 'gift_card',
        points_redeemed: 5000,
        gmv_cents: 10_000,
        wearable_verified: false,
        fraud_check_passed: true,
      });
    expect(unverified.status).toBe(400);
    expect(unverified.body.error.code).toBe('WEARABLE_VERIFICATION_REQUIRED');

    const fraudFailed = await request(app)
      .post('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        reward_channel: 'hsa',
        points_redeemed: 2500,
        gmv_cents: 5_000,
        wearable_verified: true,
        fraud_check_passed: false,
      });
    expect(fraudFailed.status).toBe(403);
    expect(fraudFailed.body.error.code).toBe('FRAUD_CHECK_FAILED');
  });

  it('creates stipend redemption with 5% GMV take-rate, SHA-256 digest, HMAC-SHA256 webhook signature, and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      reward_channel: 'gear_stipend',
      points_redeemed: 10_000,
      gmv_cents: 12_345,
      reward_redemption_pct: 72,
      wearable_verified: true,
      fraud_check_passed: true,
      metadata: { partner: 'acme-gear' },
    };

    const created = await request(app)
      .post('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f63-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.platform_fee_cents).toBe(617);
    expect(created.body.item.status).toBe('redeemed');
    expect(created.body.item.ledger_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.webhook_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.wellness_stipend_marketplace.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f63-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY)
      .send({
        reward_channel: 'hsa',
        points_redeemed: 4000,
        gmv_cents: 8000,
        reward_redemption_pct: 65,
        wearable_verified: true,
        fraud_check_passed: true,
      });
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(false);
    expect(created.body.item.status).toBe('sla_breach');
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/wellness-stipend-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        reward_redemption_pct: 78,
        status: 'redeemed',
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.item.status).toBe('redeemed');

    const conflict = await request(app)
      .patch(`/api/v2/prod/wellness-stipend-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, reward_redemption_pct: 80 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/wellness-stipend-marketplace/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/wellness-stipend-marketplace/${id}`)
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
      .get('/api/v2/prod/wellness-stipend-marketplace/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: wellness_stipend_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/wellness-stipend-marketplace')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
