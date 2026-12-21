import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F26CommsDeliveryRow,
  F26EmailEdgeRepository,
} from '../../comms/email/f26EmailEdgeRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF26EmailEdgeRouter } from '../../routes/v2/f26EmailEdgeRoutes.js';

const TEST_SECRET =
  'test-batch6-f26-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111126';
const TENANT_B = '22222222-2222-4222-8222-222222222226';
const WRITE_KEY = 'sk_live_f26_write_key_001';

function createMockDbHarness() {
  const rows: F26CommsDeliveryRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f26-a',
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
        sql.includes('FROM public.rj_sparky_fitness_comms_delivery_log_f26') &&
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
          'INSERT INTO public.rj_sparky_fitness_comms_delivery_log_f26'
        )
      ) {
        const now = new Date().toISOString();
        const row: F26CommsDeliveryRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          direction: String(params[2]),
          recipient_hash: String(params[3]),
          mta_sts_policy: String(params[4]),
          dkim_signature_hmac: String(params[5]),
          enqueue_latency_ms: Number(params[6]),
          status: String(params[7]),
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
        sql.includes('FROM public.rj_sparky_fitness_comms_delivery_log_f26') &&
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
        sql.includes('FROM public.rj_sparky_fitness_comms_delivery_log_f26') &&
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
          'UPDATE public.rj_sparky_fitness_comms_delivery_log_f26'
        ) &&
        sql.includes('version = $3')
      ) {
        const [id, tenantId, expectedVersion, status, policy, checksum] =
          params as [
            string,
            string,
            number,
            string | null,
            string | null,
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
        if (status !== null) target.status = status;
        if (policy !== null) target.mta_sts_policy = policy;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_comms_delivery_log_f26'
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
  const repo = new F26EmailEdgeRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/email-edge',
    createF26EmailEdgeRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F26 Branded Email Edge & Inbound Reply Pipe', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/email-edge/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F26');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/email-edge/deliveries')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({ recipient_address: 'coach@sparkyfitness.dev' });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid email payloads and forged DKIM HMAC with 400', async () => {
    const { app } = buildTestApp();
    const badEmail = await request(app)
      .post('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY)
      .send({ recipient_address: 'not-an-email' });
    expect(badEmail.status).toBe(400);

    const forgedDkim = await request(app)
      .post('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY)
      .send({
        recipient_address: 'coach@sparkyfitness.dev',
        dkim_signature_hmac: 'a'.repeat(64),
      });
    expect(forgedDkim.status).toBe(400);
    expect(forgedDkim.body.error.code).toBe('INVALID_DKIM_HMAC');
  });

  it('creates signed DKIM delivery with <120ms SLA, idempotency replay, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f26-1')
      .send({
        direction: 'outbound',
        recipient_address: 'athlete@sparkyfitness.dev',
        mta_sts_policy: 'enforce',
        enqueue_latency_ms: 42,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('enqueued');
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f26-1')
      .send({
        direction: 'outbound',
        recipient_address: 'athlete@sparkyfitness.dev',
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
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
      .post('/api/v2/prod/email-edge/deliveries')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        direction: 'inbound',
        recipient_address: 'replies@sparkyfitness.dev',
        enqueue_latency_ms: 150,
      });
    const id = created.body.item.id as string;
    expect(created.body.item.status).toBe('sla_breach');

    const sseRes = await request(app)
      .get(`/api/v2/prod/email-edge/deliveries/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: email.enqueued');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/email-edge/deliveries/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'delivered' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/email-edge/deliveries/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'bounced' });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/email-edge/deliveries/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/prod/email-edge/deliveries/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/email-edge/deliveries')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
