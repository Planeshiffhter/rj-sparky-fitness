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
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import {
  type F40BindingStatus,
  type F40PlatformIntegrationBindingRow,
  F40PlatformIntegrationRepository,
  type F40PlatformTrack,
  type PlatformWorkflowStep,
} from '../../platform/integration/f40PlatformIntegrationRepository.js';
import { createF40PlatformIntegrationRouter } from '../../routes/v2/f40PlatformIntegrationRoutes.js';

const TEST_SECRET =
  'test-batch8-f40-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111140';
const TENANT_B = '22222222-2222-4222-8222-222222222240';
const WRITE_KEY = 'sk_live_f40_write_key_001';

function createMockDbHarness() {
  const rows: F40PlatformIntegrationBindingRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f40-a',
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
          'FROM public.rj_sparky_fitness_platform_integration_bindings_f40'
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
          'INSERT INTO public.rj_sparky_fitness_platform_integration_bindings_f40'
        )
      ) {
        const now = new Date().toISOString();
        const row: F40PlatformIntegrationBindingRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          platform_track: String(params[2]) as F40PlatformTrack,
          sdk_version: String(params[3]),
          participating_repos_json: JSON.parse(String(params[4])) as string[],
          workflow_steps_json: JSON.parse(
            String(params[5])
          ) as PlatformWorkflowStep[],
          standalone_guaranteed: Boolean(params[6]),
          bootstrap_ms: Number(params[7]),
          contract_digest: String(params[8]),
          status: String(params[9]) as F40BindingStatus,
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_platform_integration_bindings_f40'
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
          'FROM public.rj_sparky_fitness_platform_integration_bindings_f40'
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
          'UPDATE public.rj_sparky_fitness_platform_integration_bindings_f40'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          platformTrack,
          sdkVersion,
          participatingReposRaw,
          workflowStepsRaw,
          standaloneGuaranteed,
          bootstrapMs,
          contractDigest,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          F40PlatformTrack | null,
          string | null,
          string | null,
          string | null,
          boolean | null,
          number | null,
          string | null,
          F40BindingStatus | null,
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
        if (platformTrack !== null) target.platform_track = platformTrack;
        if (sdkVersion !== null) target.sdk_version = sdkVersion;
        if (participatingReposRaw !== null) {
          target.participating_repos_json = JSON.parse(
            participatingReposRaw
          ) as string[];
        }
        if (workflowStepsRaw !== null) {
          target.workflow_steps_json = JSON.parse(
            workflowStepsRaw
          ) as PlatformWorkflowStep[];
        }
        if (standaloneGuaranteed !== null) {
          target.standalone_guaranteed = standaloneGuaranteed;
        }
        if (bootstrapMs !== null) target.bootstrap_ms = bootstrapMs;
        if (contractDigest !== null) target.contract_digest = contractDigest;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_platform_integration_bindings_f40'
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
  const repo = new F40PlatformIntegrationRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/platform-integration',
    createF40PlatformIntegrationRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F40 Final Platform Integration', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get(
      '/api/v2/prod/platform-integration/healthz'
    );
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F40');
    expect(res.body.schema).toBe('contracts.platform.sdk.p1_p8.v1');
    expect(res.body.sla_target).toBe('< 500ms SDK bootstrap');
  });

  it('rejects unauthenticated requests (401) and cross-tenant spoofing (403)', async () => {
    const { app } = buildTestApp();
    const unauthRes = await request(app)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(unauthRes.status).toBe(401);

    const spoofRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R04'],
        standalone_guaranteed: true,
        bootstrap_ms: 180,
      });
    expect(spoofRes.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({ sdk_version: '', bootstrap_ms: -5 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects cyclic workflow DAGs with 400 CYCLE_DETECTED via Kahn DAG check', async () => {
    const { app } = buildTestApp();
    const cycleRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R18'],
        workflow_steps: [
          { id: 'init', depends_on: ['verify'], action: 'bootstrap_sdk' },
          { id: 'bind', depends_on: ['init'], action: 'bind_contracts' },
          { id: 'verify', depends_on: ['bind'], action: 'verify_health' },
        ],
        standalone_guaranteed: true,
        bootstrap_ms: 210,
      });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.error.code).toBe('CYCLE_DETECTED');

    const selfLoopRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14'],
        workflow_steps: [{ id: 's1', depends_on: ['s1'], action: 'loop' }],
        standalone_guaranteed: true,
        bootstrap_ms: 150,
      });
    expect(selfLoopRes.status).toBe(400);
    expect(selfLoopRes.body.error.code).toBe('CYCLE_DETECTED');
  });

  it('rejects unknown repos (400 UNKNOWN_REPO) and missing standalone guarantee (400 STANDALONE_GUARANTEE_REQUIRED)', async () => {
    const { app } = buildTestApp();
    const unknownRepoRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R99'],
        standalone_guaranteed: true,
        bootstrap_ms: 150,
      });
    expect(unknownRepoRes.status).toBe(400);
    expect(unknownRepoRes.body.error.code).toBe('UNKNOWN_REPO');

    const noStandaloneRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R06'],
        standalone_guaranteed: false,
        bootstrap_ms: 150,
      });
    expect(noStandaloneRes.status).toBe(400);
    expect(noStandaloneRes.body.error.code).toBe(
      'STANDALONE_GUARANTEE_REQUIRED'
    );
  });

  it('supports POST idempotent replay, SHA-256 contract_digest, standalone status, and SLA breach detection', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f40-1')
      .send({
        platform_track: 'integrated',
        sdk_version: '1.2.0',
        participating_repos: ['R04', 'R14', 'R39'],
        workflow_steps: [
          { id: 's1', action: 'load_contracts' },
          { id: 's2', depends_on: ['s1'], action: 'register_sdk' },
        ],
        standalone_guaranteed: true,
        bootstrap_ms: 240,
        metadata: { region: 'ap-south-1' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('integrated');
    expect(createRes.body.item.contract_digest).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.final_platform_integration.v1'
    );
    expect(createRes.body.event.source).toBe(
      '/api/v2/prod/platform-integration'
    );

    const replayRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f40-1')
      .send({
        platform_track: 'integrated',
        sdk_version: '1.2.0',
        participating_repos: ['R14'],
        standalone_guaranteed: true,
        bootstrap_ms: 240,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);

    const breachRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'standalone_only',
        sdk_version: '1.2.0',
        participating_repos: ['R14'],
        standalone_guaranteed: true,
        bootstrap_ms: 650,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);

    const standaloneRes = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'standalone_only',
        sdk_version: '1.2.0',
        participating_repos: ['R14'],
        standalone_guaranteed: true,
        bootstrap_ms: 190,
      });
    expect(standaloneRes.status).toBe(201);
    expect(standaloneRes.body.item.status).toBe('standalone');
    expect(standaloneRes.body.sla_met).toBe(true);
  });

  it('enforces PATCH optimistic locking with 200 on valid version and 409 on stale version', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY)
      .send({
        platform_track: 'integrated',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R27'],
        standalone_guaranteed: true,
        bootstrap_ms: 300,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/platform-integration/bindings/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        bootstrap_ms: 210,
        status: 'integrated',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/platform-integration/bindings/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        bootstrap_ms: 150,
      });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces DELETE soft-delete non-resurrection returning 404 on subsequent reads', async () => {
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
      .post('/api/v2/prod/platform-integration/bindings')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        platform_track: 'hybrid',
        sdk_version: '1.0.0',
        participating_repos: ['R14', 'R33'],
        standalone_guaranteed: true,
        bootstrap_ms: 220,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/platform-integration/bindings/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDel = await request(app)
      .get(`/api/v2/prod/platform-integration/bindings/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);

    const listAfterDel = await request(app)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('Authorization', `Bearer ${bearer}`);
    expect(listAfterDel.status).toBe(200);
    expect(listAfterDel.body.count).toBe(0);
  });

  it('enforces 429 rate limiting, 503 circuit breaker, degraded fallback, and SSE /stream', async () => {
    const { app, harness, resilience } = buildTestApp(3);

    const sseRes = await request(app)
      .get('/api/v2/prod/platform-integration/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: integration.snapshot');
    expect(sseRes.text).toContain('event: integration.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateApp } = buildTestApp(1);
    const okRes = await request(rateApp)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY);
    expect(okRes.status).toBe(200);
    const limitedRes = await request(rateApp)
      .get('/api/v2/prod/platform-integration/bindings')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
