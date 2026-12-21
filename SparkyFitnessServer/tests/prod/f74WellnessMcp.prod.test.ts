import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F74WellnessMcpRepository,
  type F74WellnessMcpRow,
} from '../../agents/mcp/f74WellnessMcpRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF74WellnessMcpRouter } from '../../routes/v2/f74WellnessMcpRoutes.js';

const TEST_SECRET =
  'test-batch15-f74-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111174';
const WRITE_KEY = 'sk_live_f74_write_key_001';

function createMockDbHarness() {
  const rows: F74WellnessMcpRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f74-a',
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
        const row: F74WellnessMcpRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          agent_client_name: String(params[2]),
          metric_scope_list: JSON.parse(String(params[3])) as string[],
          r22_oauth_scoped: Boolean(params[4]),
          r38_firewall_passed: Boolean(params[5]),
          pro_mcp_adoption_pct: Number(params[6]),
          grant_digest: String(params[7]),
          token_hmac: String(params[8]),
          status: String(params[9]) as F74WellnessMcpRow['status'],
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
        sql.includes('UPDATE public.rj_sparky_fitness_wellness_mcp_grants_f74')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          metricScopeListJson,
          proMcpAdoptionPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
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
        if (metricScopeListJson !== null) {
          found.metric_scope_list = JSON.parse(metricScopeListJson) as string[];
        }
        if (proMcpAdoptionPct !== null) {
          found.pro_mcp_adoption_pct = proMcpAdoptionPct;
        }
        if (status !== null) {
          found.status = status as F74WellnessMcpRow['status'];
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
    '/api/v2/prod/personal-wellness-mcp',
    createF74WellnessMcpRouter({
      repository: new F74WellnessMcpRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F74 MCP Server for Personal Wellness Agents (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/personal-wellness-mcp/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F74');
    expect(health.body.schema).toBe('agents.personal_wellness_mcp.v1');
    expect(health.body.sla_target).toBe('>= 15% Pro MCP adoption');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/personal-wellness-mcp');
    expect(unauth.status).toBe(401);
  });

  it('rejects unscoped OAuth (403) and failed schema firewall (400)', async () => {
    const app = buildApp();
    const unscoped = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .send({
        agent_client_name: 'claude-wellness-agent',
        metric_scope_list: ['sleep:read', 'hrv:read'],
        r22_oauth_scoped: false,
        r38_firewall_passed: true,
      });
    expect(unscoped.status).toBe(403);
    expect(unscoped.body.error.code).toBe('GRANULAR_OAUTH_SCOPE_REQUIRED');

    const blocked = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .send({
        agent_client_name: 'claude-wellness-agent',
        metric_scope_list: ['sleep:read'],
        r22_oauth_scoped: true,
        r38_firewall_passed: false,
      });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('MCP_SCHEMA_GUARD_BLOCKED');
  });

  it('creates MCP grant with HMAC-SHA256 + SHA-256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      agent_client_name: 'personal-coach-mcp',
      metric_scope_list: ['workouts:read', 'recovery:read'],
      r22_oauth_scoped: true,
      r38_firewall_passed: true,
      pro_mcp_adoption_pct: 21,
    };

    const created = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f74-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('active');
    expect(created.body.item.grant_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.token_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.personal_wellness_mcp.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f74-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when pro_mcp_adoption_pct is below 15', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .send({
        agent_client_name: 'low-adoption-agent',
        metric_scope_list: ['steps:read'],
        r22_oauth_scoped: true,
        r38_firewall_passed: true,
        pro_mcp_adoption_pct: 10,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY)
      .send({
        agent_client_name: 'sync-agent',
        metric_scope_list: ['nutrition:read'],
        r22_oauth_scoped: true,
        r38_firewall_passed: true,
        pro_mcp_adoption_pct: 18,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/personal-wellness-mcp/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, pro_mcp_adoption_pct: 24 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/personal-wellness-mcp/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, pro_mcp_adoption_pct: 16 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/personal-wellness-mcp/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/personal-wellness-mcp/${id}`)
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
      .get('/api/v2/prod/personal-wellness-mcp/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: wellness_mcp_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/personal-wellness-mcp')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
