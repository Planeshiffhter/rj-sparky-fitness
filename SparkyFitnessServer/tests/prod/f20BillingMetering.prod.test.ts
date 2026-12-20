import express, { type Express } from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import { createF20BillingMeteringRouter } from '../../routes/v2/f20BillingMeteringRoutes.js';

const TEST_SIGNING_SECRET = 'r14-f20-prod-test-signing-secret-32chars';
const TENANT_A = 'tenant-alpha-billing';
const TENANT_B = 'tenant-beta-billing';

interface EntitlementRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string | null;
  plan_tier: string;
  meter_name: string;
  quota_limit: number;
  usage_consumed: number;
  unit_price_cents: number;
  currency: string;
  billing_cycle: string;
  status: string;
  metadata: Record<string, unknown>;
  idempotency_key: string | null;
  request_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockPgClientFactory(rows: EntitlementRow[]): DbClientFactory {
  return async (_tenantId: string): Promise<DbClientLike> => ({
    query: async (sql: string, params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const key = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('INSERT INTO public.r14_f20_billing_entitlements')
      ) {
        const now = new Date().toISOString();
        const parsedMetadata =
          typeof params[12] === 'string'
            ? (JSON.parse(params[12]) as Record<string, unknown>)
            : {};
        const newRow: EntitlementRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          stripe_customer_id: String(params[2]),
          stripe_subscription_id:
            params[3] === null || params[3] === undefined
              ? null
              : String(params[3]),
          plan_tier: String(params[4]),
          meter_name: String(params[5]),
          quota_limit: Number(params[6]),
          usage_consumed: Number(params[7]),
          unit_price_cents: Number(params[8]),
          currency: String(params[9]),
          billing_cycle: String(params[10]),
          status: String(params[11]),
          metadata: parsedMetadata,
          idempotency_key:
            params[13] === null || params[13] === undefined
              ? null
              : String(params[13]),
          request_hash: String(params[14]),
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.push(newRow);
        return { rows: [{ ...newRow }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0]);
        const limit = Number(params[1]);
        const matched = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice()
          .reverse()
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f20_billing_entitlements') &&
        normalized.includes('SET deleted_at = NOW()')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        target.deleted_at = now;
        target.updated_at = now;
        return { rows: [{ id: target.id }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f20_billing_entitlements') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }

        const setMatch = normalized.match(/SET (.+) WHERE/);
        if (setMatch && setMatch[1]) {
          const clauses = setMatch[1].split(',').map((c) => c.trim());
          for (const clause of clauses) {
            const paramMatch = clause.match(
              /^(\w+)\s*=\s*\$(\d+)(?:::jsonb)?$/
            );
            if (paramMatch && paramMatch[1] && paramMatch[2]) {
              const col = paramMatch[1];
              const paramIndex = Number(paramMatch[2]) - 1;
              const rawVal = params[paramIndex];
              if (col === 'metadata' && typeof rawVal === 'string') {
                target.metadata = JSON.parse(rawVal) as Record<string, unknown>;
              } else if (col === 'stripe_subscription_id') {
                target.stripe_subscription_id =
                  rawVal === null || rawVal === undefined
                    ? null
                    : String(rawVal);
              } else if (
                col === 'plan_tier' ||
                col === 'billing_cycle' ||
                col === 'status'
              ) {
                target[col] = String(rawVal);
              } else if (
                col === 'quota_limit' ||
                col === 'usage_consumed' ||
                col === 'unit_price_cents'
              ) {
                target[col] = Number(rawVal);
              }
            }
          }
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock PG client: ${normalized}`);
    },
    release: () => undefined,
  });
}

function createMockAuthDbExecutor(
  apiKeyRecords: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    query: async (_sql: string, params: unknown[] = []) => {
      const keyHash = typeof params[0] === 'string' ? params[0] : '';
      const record = apiKeyRecords.get(keyHash);
      return { rows: record ? [record] : [] };
    },
  };
}

function makeBearerToken(
  tenantId: string,
  roles: ProdRole[] = ['member']
): string {
  return signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

describe('R14-F20 Stripe/Usage Metering & Self-Serve Billing (prod)', () => {
  let app: Express;
  let rows: EntitlementRow[];
  let apiKeyStore: Map<string, Record<string, unknown>>;
  let resilience: TenantResilienceController;
  const readOnlyApiKey = 'sf_readonly_billing_metering_key_001';

  beforeEach(() => {
    rows = [];
    apiKeyStore = new Map<string, Record<string, unknown>>([
      [
        sha256Hex(readOnlyApiKey),
        {
          id: 'key-ro-billing-1',
          reference_id: TENANT_A,
          permissions: JSON.stringify({ readOnly: true }),
          enabled: true,
          expires_at: null,
        },
      ],
    ]);

    resilience = new TenantResilienceController({
      maxTokens: 25,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });

    const router = createF20BillingMeteringRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });

    app = express();
    app.use(express.json());
    app.use('/api/v2/billing-metering', router);
    app.use(
      '/api/v2/rj_sparky_fitness/stripe-usage-metering-self-serve-billing',
      router
    );
  });

  it('serves /healthz on both dedicated routes with Cache-Control: no-store', async () => {
    const res1 = await request(app).get('/api/v2/billing-metering/healthz');
    expect(res1.status).toBe(200);
    expect(res1.headers['cache-control']).toBe('no-store');
    expect(res1.body.status).toBe('ok');
    expect(res1.body.feature).toBe('R14-F20');

    const res2 = await request(app).get(
      '/api/v2/rj_sparky_fitness/stripe-usage-metering-self-serve-billing/healthz'
    );
    expect(res2.status).toBe(200);
    expect(res2.body.service).toBe('stripe-usage-metering-self-serve-billing');
  });

  it('returns 401 when unauthenticated or when spoofable role headers are sent', async () => {
    const missingAuth = await request(app).get(
      '/api/v2/billing-metering/entitlements'
    );
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.headers['cache-control']).toBe('no-store');

    const spoofedHeader = await request(app)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedHeader.status).toBe(401);
  });

  it('returns 403 for viewer role, read-only API key writes, and cross-tenant header mismatch', async () => {
    const viewerToken = makeBearerToken(TENANT_A, ['viewer']);
    const viewerWrite = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        stripe_customer_id: 'cus_viewer_001',
        meter_name: 'ai_coach_tokens',
        quota_limit: 1000,
      });
    expect(viewerWrite.status).toBe(403);

    const roKeyWrite = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('x-api-key', readOnlyApiKey)
      .send({
        stripe_customer_id: 'cus_ro_001',
        meter_name: 'ai_coach_tokens',
        quota_limit: 1000,
      });
    expect(roKeyWrite.status).toBe(403);

    const roKeyRead = await request(app)
      .get('/api/v2/billing-metering/entitlements')
      .set('x-api-key', readOnlyApiKey);
    expect(roKeyRead.status).toBe(200);

    const crossTenant = await request(app)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-tenant-id', TENANT_B);
    expect(crossTenant.status).toBe(403);
  });

  it('returns 400 on invalid create and patch payloads', async () => {
    const token = makeBearerToken(TENANT_A);

    const badCreate = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        stripe_customer_id: 'cu',
        meter_name: '',
        quota_limit: -50,
      });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error.code).toBe('INVALID_PAYLOAD');

    const badPatch = await request(app)
      .patch('/api/v2/billing-metering/entitlements/nonexistent-id')
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 0,
      });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('INVALID_PAYLOAD');
  });

  it('creates entitlements with quota_exceeded derivation, CloudEvents 1.0, and idempotent replay', async () => {
    const token = makeBearerToken(TENANT_A);

    const activePayload = {
      stripe_customer_id: 'cus_alpha_001',
      stripe_subscription_id: 'sub_alpha_001',
      plan_tier: 'pro',
      meter_name: 'ai_coach_tokens',
      quota_limit: 1000,
      usage_consumed: 250,
      unit_price_cents: 5,
      currency: 'USD',
      billing_cycle: 'monthly',
      metadata: { source: 'self-serve-portal' },
    };

    const createActive = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-ent-001')
      .send(activePayload);

    expect(createActive.status).toBe(201);
    expect(createActive.headers['cache-control']).toBe('no-store');
    expect(createActive.body.idempotentReplay).toBe(false);
    expect(createActive.body.data.status).toBe('active');
    expect(createActive.body.data.currency).toBe('usd');
    expect(createActive.body.data.version).toBe(1);
    expect(createActive.body.event.specversion).toBe('1.0');
    expect(createActive.body.event.type).toBe(
      'com.vitatalent.r14.stripe_usage_metering_self_serve_billing.v1'
    );

    const replayActive = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-ent-001')
      .send(activePayload);

    expect(replayActive.status).toBe(200);
    expect(replayActive.headers['idempotency-replayed']).toBe('true');
    expect(replayActive.body.idempotentReplay).toBe(true);
    expect(replayActive.body.data.id).toBe(createActive.body.data.id);
    expect(rows.length).toBe(1);

    const createExceeded = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        stripe_customer_id: 'cus_alpha_002',
        meter_name: 'wearable_sync_calls',
        quota_limit: 500,
        usage_consumed: 650,
        status: 'active',
      });

    expect(createExceeded.status).toBe(201);
    expect(createExceeded.body.data.status).toBe('quota_exceeded');
    expect(createExceeded.body.data.usage_consumed).toBe(650);
  });

  it('enforces optimistic locking (409 on stale version, 200 on matching version) and derives quota_exceeded on usage increment', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        stripe_customer_id: 'cus_lock_001',
        meter_name: 'nutrition_scans',
        quota_limit: 100,
        usage_consumed: 80,
      });
    const id = String(created.body.data.id);

    const stalePatch = await request(app)
      .patch(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 99,
        usage_increment: 10,
      });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(stalePatch.body.current_version).toBe(1);

    const okPatch = await request(app)
      .patch(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 1,
        usage_increment: 35,
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.data.version).toBe(2);
    expect(okPatch.body.data.usage_consumed).toBe(115);
    expect(okPatch.body.data.status).toBe('quota_exceeded');
  });

  it('soft-deletes entitlements and prevents resurrection (404 on subsequent reads/updates/deletes)', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        stripe_customer_id: 'cus_delete_001',
        meter_name: 'coach_seats',
        quota_limit: 10,
        usage_consumed: 2,
      });
    const id = String(created.body.data.id);

    const delRes = await request(app)
      .delete(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const getAfter = await request(app)
      .get(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expected_version: 1, quota_limit: 20 });
    expect(patchAfter.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/billing-metering/entitlements/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting without impacting other tenants', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });
    const tightRouter = createF20BillingMeteringRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience: tightResilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });
    const tightApp = express();
    tightApp.use(express.json());
    tightApp.use('/api/v2/billing-metering', tightRouter);

    const tokenA = makeBearerToken(TENANT_A);
    const tokenB = makeBearerToken(TENANT_B);

    const r1 = await request(tightApp)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r1.status).toBe(200);

    const r2 = await request(tightApp)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r2.status).toBe(200);

    const r3 = await request(tightApp)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    const rOtherTenant = await request(tightApp)
      .get('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(rOtherTenant.status).toBe(200);
  });

  it('streams entitlement state and CloudEvent via SSE on GET /entitlements/:id/stream', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/billing-metering/entitlements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        stripe_customer_id: 'cus_sse_001',
        meter_name: 'export_jobs',
        quota_limit: 50,
        usage_consumed: 12,
      });
    const id = String(created.body.data.id);

    const sseRes = await request(app)
      .get(`/api/v2/billing-metering/entitlements/${id}/stream`)
      .set('Authorization', `Bearer ${token}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: entitlement.state');
    expect(sseRes.text).toContain('event: entitlement.cloudevent');
    expect(sseRes.text).toContain(
      'com.vitatalent.r14.stripe_usage_metering_self_serve_billing.v1'
    );
  });
});
