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
  F27EnterpriseScimRepository,
  type F27EnterpriseScimSyncRow,
  type F27IdpProtocol,
  GENESIS_PREV_HASH,
  computeEntryHash,
} from '../../enterprise/sso/f27EnterpriseScimRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF27EnterpriseScimRouter } from '../../routes/v2/f27EnterpriseScimRoutes.js';

const TEST_SECRET =
  'test-batch6-f27-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111127';
const TENANT_B = '22222222-2222-4222-8222-222222222227';
const WRITE_KEY = 'sk_live_f27_write_key_001';

function createMockDbHarness() {
  const rows: F27EnterpriseScimSyncRow[] = [];
  let seq = 0;
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f27-a',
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
          'FROM public.rj_sparky_fitness_enterprise_scim_sync_f27'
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
        sql.includes('SELECT entry_hash') &&
        sql.includes('FROM public.rj_sparky_fitness_enterprise_scim_sync_f27')
      ) {
        const [tenantId] = params as [string];
        const tenantRows = rows
          .filter((r) => r.tenant_id === tenantId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return {
          rows:
            tenantRows.length > 0
              ? [{ entry_hash: tenantRows[0].entry_hash }]
              : [],
        };
      }
      if (
        sql.includes(
          'INSERT INTO public.rj_sparky_fitness_enterprise_scim_sync_f27'
        )
      ) {
        seq += 1;
        const now = new Date(Date.UTC(2026, 11, 19, 0, 0, seq)).toISOString();
        const row: F27EnterpriseScimSyncRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          idp_protocol: String(params[2]) as F27IdpProtocol,
          scim_group_external_id: String(params[3]),
          rebac_tuples_json: JSON.parse(String(params[4])) as Record<
            string,
            unknown
          >[],
          propagation_ms: Number(params[5]),
          prev_hash: String(params[6]),
          entry_hash: String(params[7]),
          status: String(params[8]),
          version: 1,
          payload_json: JSON.parse(String(params[9])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[10]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_enterprise_scim_sync_f27'
        ) &&
        sql.includes('ORDER BY created_at DESC')
      ) {
        const [tenantId, limit] = params as [string, number];
        return {
          rows: rows
            .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, limit) as unknown as Record<string, unknown>[],
        };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_enterprise_scim_sync_f27'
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
          'UPDATE public.rj_sparky_fitness_enterprise_scim_sync_f27'
        ) &&
        sql.includes('version = $3')
      ) {
        const [id, tenantId, expectedVersion, propMs, status, checksum] =
          params as [
            string,
            string,
            number,
            number | null,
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
        if (propMs !== null) target.propagation_ms = propMs;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_enterprise_scim_sync_f27'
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
  const repo = new F27EnterpriseScimRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/enterprise-scim',
    createF27EnterpriseScimRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F27 Enterprise SSO (SAML/OIDC), SCIM & Immutable Audit Log', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/enterprise-scim/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F27');
  });

  it('rejects unauthenticated requests with 401 even when spoofed headers are sent', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v2/prod/enterprise-scim/syncs')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(res.status).toBe(401);
  });

  it('rejects spoofed x-tenant-id mismatch with 403 for authenticated callers', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        idp_protocol: 'oidc',
        scim_group_external_id: 'grp-spoof',
        rebac_tuples: [{ object: 'doc:1', relation: 'viewer' }],
        propagation_ms: 18,
      });
    expect(res.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        idp_protocol: 'ldap',
        scim_group_external_id: '',
        propagation_ms: -5,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates sync with genesis hash, <50ms SLA check, CloudEvents 1.0, and idempotency replay 200', async () => {
    const { app } = buildTestApp();
    const tuples = [{ object: 'workspace:alpha', relation: 'member' }];
    const createRes = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f27-1')
      .send({
        idp_protocol: 'oidc',
        scim_group_external_id: 'grp-fitness-coaches',
        rebac_tuples: tuples,
        propagation_ms: 24,
        metadata: { idp_issuer: 'https://idp.example.com' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('synced');
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.prev_hash).toBe(GENESIS_PREV_HASH);
    expect(createRes.body.item.entry_hash).toBe(
      computeEntryHash({
        prevHash: GENESIS_PREV_HASH,
        tenantId: TENANT_A,
        scimGroupExternalId: 'grp-fitness-coaches',
        rebacTuples: tuples,
        idpProtocol: 'oidc',
      })
    );
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f27-1')
      .send({
        idp_protocol: 'oidc',
        scim_group_external_id: 'grp-fitness-coaches',
        rebac_tuples: tuples,
        propagation_ms: 24,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('links sequential audit log entries via prev_hash and flags >=50ms as sla_breach', async () => {
    const { app } = buildTestApp();
    const firstRes = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        idp_protocol: 'saml',
        scim_group_external_id: 'grp-admins',
        rebac_tuples: [{ object: 'tenant:a', relation: 'admin' }],
        propagation_ms: 12,
      });
    expect(firstRes.status).toBe(201);
    expect(firstRes.body.item.prev_hash).toBe(GENESIS_PREV_HASH);

    const secondTuples = [{ object: 'tenant:a', relation: 'auditor' }];
    const secondRes = await request(app)
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY)
      .send({
        idp_protocol: 'oidc',
        scim_group_external_id: 'grp-auditors',
        rebac_tuples: secondTuples,
        propagation_ms: 68,
      });
    expect(secondRes.status).toBe(201);
    expect(secondRes.body.item.prev_hash).toBe(firstRes.body.item.entry_hash);
    expect(secondRes.body.item.entry_hash).toBe(
      computeEntryHash({
        prevHash: firstRes.body.item.entry_hash as string,
        tenantId: TENANT_A,
        scimGroupExternalId: 'grp-auditors',
        rebacTuples: secondTuples,
        idpProtocol: 'oidc',
      })
    );
    expect(secondRes.body.item.status).toBe('sla_breach');
    expect(secondRes.body.sla_met).toBe(false);
  });

  it('supports list/get (200), optimistic locking (409), soft delete non-resurrection (404), and SSE streaming', async () => {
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
      .post('/api/v2/prod/enterprise-scim/syncs')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        idp_protocol: 'saml',
        scim_group_external_id: 'grp-ops',
        rebac_tuples: [{ object: 'ops:dashboard', relation: 'editor' }],
        propagation_ms: 19,
      });
    const id = created.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v2/prod/enterprise-scim/syncs')
      .set('Authorization', `Bearer ${bearer}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const getRes = await request(app)
      .get(`/api/v2/prod/enterprise-scim/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);

    const sseRes = await request(app)
      .get(`/api/v2/prod/enterprise-scim/syncs/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: scim.sync');
    expect(sseRes.text).toContain('event: scim.done');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/enterprise-scim/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'revoked' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('revoked');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/enterprise-scim/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'synced' });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/enterprise-scim/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/prod/enterprise-scim/syncs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting and degraded fallback / 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/enterprise-scim/syncs')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
