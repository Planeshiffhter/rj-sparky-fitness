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
  type F62HrisSsoProvisioningRow,
  F62HrisSsoRepository,
} from '../../enterprise/hris/f62HrisSsoRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF62HrisSsoRouter } from '../../routes/v2/f62HrisSsoRoutes.js';

const TEST_SECRET =
  'test-batch13-f62-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111162';
const WRITE_KEY = 'sk_live_f62_write_key_001';

function createMockDbHarness() {
  const rows: F62HrisSsoProvisioningRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f62-a',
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
        const row: F62HrisSsoProvisioningRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          hris_provider: String(
            params[2]
          ) as F62HrisSsoProvisioningRow['hris_provider'],
          protocol_mode: String(
            params[3]
          ) as F62HrisSsoProvisioningRow['protocol_mode'],
          synced_member_count: Number(params[4]),
          onboarding_minutes: Number(params[5]),
          pii_minimized: Boolean(params[6]),
          connector_retry_count: Number(params[7]),
          sync_digest: String(params[8]),
          webhook_hmac: String(params[9]),
          status: String(params[10]) as F62HrisSsoProvisioningRow['status'],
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
        sql.includes(
          'UPDATE public.rj_sparky_fitness_hris_sso_provisioning_f62'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          syncedMemberCount,
          onboardingMinutes,
          connectorRetryCount,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          number | null,
          F62HrisSsoProvisioningRow['status'] | null,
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
        if (syncedMemberCount !== null) {
          found.synced_member_count = syncedMemberCount;
        }
        if (onboardingMinutes !== null) {
          found.onboarding_minutes = onboardingMinutes;
        }
        if (connectorRetryCount !== null) {
          found.connector_retry_count = connectorRetryCount;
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
    '/api/v2/prod/hris-sso-provisioning',
    createF62HrisSsoRouter({
      repository: new F62HrisSsoRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F62 HRIS & SSO Auto-Provisioning (Workday/Okta) (prod)', () => {
  it('exposes public healthz and returns 401 without valid API key', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/hris-sso-provisioning/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body).toEqual({
      feature: 'R14-F62',
      status: 'ok',
      degraded: false,
      schema: 'enterprise.hris_sso_provisioning.v1',
      sla_target: '< 15m org onboarding',
    });
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/hris-sso-provisioning');
    expect(unauth.status).toBe(401);
  });

  it('rejects non-minimized PII sync (400 ZERO_PII_SYNC_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .send({
        hris_provider: 'workday',
        protocol_mode: 'scim_2_0',
        synced_member_count: 150,
        onboarding_minutes: 8,
        pii_minimized: false,
        connector_retry_count: 0,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ZERO_PII_SYNC_REQUIRED');
  });

  it('rejects connector retry counts above 5 (400 RETRY_LIMIT_EXCEEDED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .send({
        hris_provider: 'okta',
        protocol_mode: 'oidc',
        synced_member_count: 85,
        onboarding_minutes: 10,
        pii_minimized: true,
        connector_retry_count: 6,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('RETRY_LIMIT_EXCEEDED');
  });

  it('creates provisioning record with HMAC-SHA256 webhook_hmac and SHA-256 sync_digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      hris_provider: 'workday',
      protocol_mode: 'scim_2_0',
      synced_member_count: 240,
      onboarding_minutes: 11,
      pii_minimized: true,
      connector_retry_count: 0,
      metadata: { directory: 'prod-us' },
    };

    const created = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f62-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.idempotent_replay).toBe(false);
    expect(created.body.item.status).toBe('synced');
    expect(created.body.item.sync_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.webhook_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.hris_sso_auto_provisioning.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f62-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
    expect(replay.body.item.webhook_hmac).toBe(created.body.item.webhook_hmac);
  });

  it('marks record as sla_breach when onboarding_minutes >= 15', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .send({
        hris_provider: 'bamboohr',
        protocol_mode: 'scim_2_0',
        synced_member_count: 500,
        onboarding_minutes: 15,
        pii_minimized: true,
        connector_retry_count: 0,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (200/409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY)
      .send({
        hris_provider: 'okta',
        protocol_mode: 'oidc',
        synced_member_count: 120,
        onboarding_minutes: 9,
        pii_minimized: true,
        connector_retry_count: 1,
      });
    expect(created.status).toBe(201);
    expect(created.body.item.status).toBe('retrying');
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/hris-sso-provisioning/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        synced_member_count: 125,
        status: 'synced',
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.item.synced_member_count).toBe(125);
    expect(okPatch.body.item.status).toBe('synced');

    const conflict = await request(app)
      .patch(`/api/v2/prod/hris-sso-provisioning/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, synced_member_count: 130 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/hris-sso-provisioning/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/hris-sso-provisioning/${id}`)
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
      .get('/api/v2/prod/hris-sso-provisioning/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: hris_sso_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });

  it('returns 503 CIRCUIT_OPEN when tenant circuit breaker is open', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 10,
      failureThreshold: 1,
      windowMs: 30_000,
    });
    resilience.recordFailure(TENANT_A);
    const app = buildApp(resilience);

    const listRes = await request(app)
      .get('/api/v2/prod/hris-sso-provisioning')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(503);
    expect(listRes.body.error.code).toBe('CIRCUIT_OPEN');
  });
});
