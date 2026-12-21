import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  F37FederationRepository,
  type F37FederationLinkRow,
} from '../../enterprise/federation/f37FederationRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF37FederationRouter } from '../../routes/v2/f37FederationRoutes.js';

const TEST_SECRET =
  'test-batch7-f37-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111137';
const TENANT_B = '22222222-2222-4222-8222-222222222237';
const WRITE_KEY = 'sk_live_f37_write_key_001';

function createMockDbHarness() {
  const rows: F37FederationLinkRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f37-a',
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
          'FROM public.rj_sparky_fitness_ecosystem_federation_links_f37'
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
          'INSERT INTO public.rj_sparky_fitness_ecosystem_federation_links_f37'
        )
      ) {
        const now = new Date().toISOString();
        const row: F37FederationLinkRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          partner_org_slug: String(params[2]),
          capabilities_json: JSON.parse(String(params[3])) as string[],
          negotiation_ms: Number(params[4]),
          handshake_hmac: String(params[5]),
          status: String(params[6]),
          version: 1,
          payload_json: JSON.parse(String(params[7])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[8]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_ecosystem_federation_links_f37'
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
          'FROM public.rj_sparky_fitness_ecosystem_federation_links_f37'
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
          'UPDATE public.rj_sparky_fitness_ecosystem_federation_links_f37'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          status,
          capabilitiesJson,
          negotiationMs,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          string | null,
          number | null,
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
        if (capabilitiesJson !== null) {
          target.capabilities_json = JSON.parse(capabilitiesJson) as string[];
        }
        if (negotiationMs !== null) target.negotiation_ms = negotiationMs;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_ecosystem_federation_links_f37'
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
  const repo = new F37FederationRepository(harness.clientFactory, TEST_SECRET);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/federation',
    createF37FederationRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F37 Cross-Org Federated Sharing & Data Marketplace', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/federation/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F37');
    expect(res.body.schema).toBe('enterprise.federation.v1');
    expect(res.body.sla_target).toBe('< 50ms capability negotiation');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/federation/links')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        partner_org_slug: 'apex-athletics',
        capabilities: ['read_anonymized_metrics'],
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid Zod payloads with 400 VALIDATION_ERROR', async () => {
    const { app } = buildTestApp();
    const badPayload = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .send({ partner_org_slug: '', negotiation_ms: -10 });
    expect(badPayload.status).toBe(400);
    expect(badPayload.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects disallowed federation capabilities with 400 CAPABILITY_DENIED', async () => {
    const { app } = buildTestApp();
    const denied = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .send({
        partner_org_slug: 'untrusted-partner',
        capabilities: [
          'read_anonymized_metrics',
          'export_raw_pii',
          'admin_takeover',
        ],
      });
    expect(denied.status).toBe(400);
    expect(denied.body.error.code).toBe('CAPABILITY_DENIED');
    expect(denied.body.error.denied_capabilities).toEqual([
      'export_raw_pii',
      'admin_takeover',
    ]);
  });

  it('creates federation link with idempotent replay, HMAC-SHA256 handshake, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const capabilities = [
      'webhook_event_bridge',
      'read_anonymized_metrics',
      'share_workout_templates',
    ];
    const sortedCapabilities = [...capabilities].sort();
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(`${TENANT_A}:olympic-lab:${sortedCapabilities.join(',')}`)
      .digest('hex');

    const createRes = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f37-1')
      .send({
        partner_org_slug: 'olympic-lab',
        capabilities,
        negotiation_ms: 28,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('linked');
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.handshake_hmac).toBe(expectedHmac);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.cross_org_federated_sharing_data_marketplace.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/federation');

    const replayRes = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f37-1')
      .send({
        partner_org_slug: 'olympic-lab',
        capabilities,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('marks links meeting or exceeding 50ms negotiation SLA as sla_breach', async () => {
    const { app } = buildTestApp();
    const breachRes = await request(app)
      .post('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY)
      .send({
        partner_org_slug: 'slow-partner-org',
        capabilities: ['exchange_nutrition_catalog'],
        negotiation_ms: 50,
      });

    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking (200/409) on PATCH and soft-delete non-resurrection (404) on DELETE', async () => {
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
      .post('/api/v2/prod/federation/links')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        partner_org_slug: 'partner-gym-chain',
        capabilities: ['federated_coach_roster'],
        negotiation_ms: 19,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/federation/links/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'suspended' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('suspended');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/federation/links/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'linked' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');

    const delOk = await request(app)
      .delete(`/api/v2/prod/federation/links/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/federation/links/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/federation/links/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on /stream and enforces degraded fallback, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(3);

    const sseRes = await request(app)
      .get('/api/v2/prod/federation/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: federation.snapshot');
    expect(sseRes.text).toContain('event: federation.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const limitedRes = await request(app)
      .get('/api/v2/prod/federation/links')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
