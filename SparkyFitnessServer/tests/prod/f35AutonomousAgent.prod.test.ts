import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type AgentPlanStep,
  type F35AgentRunStatus,
  F35AutonomousAgentRepository,
  type F35AutonomousAgentRunRow,
} from '../../ai/autonomous-v2/f35AutonomousAgentRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF35AutonomousAgentRouter } from '../../routes/v2/f35AutonomousAgentRoutes.js';

const TEST_SECRET =
  'test-batch7-f35-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111135';
const TENANT_B = '22222222-2222-4222-8222-222222222235';
const WRITE_KEY = 'sk_live_f35_write_key_001';

function createMockDbHarness() {
  const rows: F35AutonomousAgentRunRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f35-a',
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
          'FROM public.rj_sparky_fitness_autonomous_agent_runs_f35'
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
          'INSERT INTO public.rj_sparky_fitness_autonomous_agent_runs_f35'
        )
      ) {
        const now = new Date().toISOString();
        const row: F35AutonomousAgentRunRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          plan_key: String(params[2]),
          max_steps: Number(params[3]),
          steps_json: JSON.parse(String(params[4])) as AgentPlanStep[],
          plan_digest: String(params[5]),
          spinup_ms: Number(params[6]),
          status: String(params[7]) as F35AgentRunStatus,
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
        sql.includes(
          'FROM public.rj_sparky_fitness_autonomous_agent_runs_f35'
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
          'FROM public.rj_sparky_fitness_autonomous_agent_runs_f35'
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
          'UPDATE public.rj_sparky_fitness_autonomous_agent_runs_f35'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          maxSteps,
          stepsRaw,
          planDigest,
          spinupMs,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          string | null,
          string | null,
          number | null,
          F35AgentRunStatus | null,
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
        if (maxSteps !== null) target.max_steps = maxSteps;
        if (stepsRaw !== null) {
          target.steps_json = JSON.parse(stepsRaw) as AgentPlanStep[];
        }
        if (planDigest !== null) target.plan_digest = planDigest;
        if (spinupMs !== null) target.spinup_ms = spinupMs;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_autonomous_agent_runs_f35'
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
  const repo = new F35AutonomousAgentRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/autonomous-agent',
    createF35AutonomousAgentRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F35 Self-Optimizing Autonomous Domain Agent v2', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/autonomous-agent/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F35');
  });

  it('rejects unauthenticated requests (401) and spoofed tenant headers (403)', async () => {
    const { app } = buildTestApp();
    const unauthRes = await request(app)
      .get('/api/v2/prod/autonomous-agent/runs')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(unauthRes.status).toBe(401);

    const spoofRes = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        plan_key: 'plan:recovery_audit',
        max_steps: 5,
        steps: [{ id: 's1', action: 'inspect_metrics' }],
        spinup_ms: 420,
      });
    expect(spoofRes.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .send({ plan_key: '', max_steps: 50, spinup_ms: -10 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects cyclic plan DAGs with 400 CYCLE_DETECTED via Kahn DAG check', async () => {
    const { app } = buildTestApp();
    const cycleRes = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .send({
        plan_key: 'plan:cyclic_react',
        max_steps: 10,
        steps: [
          { id: 'plan', depends_on: ['verify'], action: 'draft_workout' },
          { id: 'execute', depends_on: ['plan'], action: 'apply_deload' },
          { id: 'verify', depends_on: ['execute'], action: 'check_fatigue' },
        ],
        spinup_ms: 350,
      });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.error.code).toBe('CYCLE_DETECTED');

    const selfLoopRes = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .send({
        plan_key: 'plan:self_loop',
        max_steps: 5,
        steps: [{ id: 's1', depends_on: ['s1'], action: 'loop' }],
        spinup_ms: 200,
      });
    expect(selfLoopRes.status).toBe(400);
    expect(selfLoopRes.body.error.code).toBe('CYCLE_DETECTED');
  });

  it('rejects plans exceeding max_steps budget with 400 STEP_BUDGET_EXCEEDED', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .send({
        plan_key: 'plan:over_budget',
        max_steps: 2,
        steps: [
          { id: 's1', action: 'gather_context' },
          { id: 's2', depends_on: ['s1'], action: 'compute_volume' },
          { id: 's3', depends_on: ['s2'], action: 'emit_recommendation' },
        ],
        spinup_ms: 300,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('STEP_BUDGET_EXCEEDED');
  });

  it('creates run with < 1500ms SLA check, SHA-256 digest, CloudEvents 1.0, and idempotency replay', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f35-1')
      .send({
        plan_key: 'plan:hypertrophy_autoreg',
        max_steps: 5,
        steps: [
          { id: 's1', action: 'read_readiness' },
          { id: 's2', depends_on: ['s1'], action: 'adjust_rpe' },
          { id: 's3', depends_on: ['s2'], action: 'persist_plan' },
        ],
        spinup_ms: 680,
        metadata: { planner: 'react_v2' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('ready');
    expect(createRes.body.item.plan_digest).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f35-1')
      .send({
        plan_key: 'plan:hypertrophy_autoreg',
        max_steps: 5,
        steps: [],
        spinup_ms: 680,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('lists and fetches autonomous agent runs for authenticated tenant', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY)
      .send({
        plan_key: 'plan:macro_rebalance',
        max_steps: 4,
        steps: [{ id: 's1', action: 'check_protein_intake' }],
        spinup_ms: 410,
      });
    const id = created.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.items[0].id).toBe(id);

    const getRes = await request(app)
      .get(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.plan_key).toBe('plan:macro_rebalance');
    expect(getRes.body.sla_met).toBe(true);
  });

  it('enforces SLA breach status, optimistic locking (409), patch guards, soft delete (404), and SSE streaming', async () => {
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
      .post('/api/v2/prod/autonomous-agent/runs')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        plan_key: 'plan:sleep_recovery',
        max_steps: 3,
        steps: [
          { id: 's1', action: 'analyze_hrv' },
          { id: 's2', depends_on: ['s1'], action: 'recommend_bedtime' },
        ],
        spinup_ms: 1750,
      });
    const id = created.body.item.id as string;
    expect(created.status).toBe(201);
    expect(created.body.item.status).toBe('sla_breach');
    expect(created.body.sla_met).toBe(false);

    const sseRes = await request(app)
      .get(`/api/v2/prod/autonomous-agent/runs/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: agent.run');
    expect(sseRes.text).toContain('event: agent.done');

    const badBudgetPatch = await request(app)
      .patch(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, max_steps: 1 });
    expect(badBudgetPatch.status).toBe(400);
    expect(badBudgetPatch.body.error.code).toBe('STEP_BUDGET_EXCEEDED');

    const badCyclePatch = await request(app)
      .patch(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        steps: [
          { id: 'a', depends_on: ['b'], action: 'step_a' },
          { id: 'b', depends_on: ['a'], action: 'step_b' },
        ],
      });
    expect(badCyclePatch.status).toBe(400);
    expect(badCyclePatch.body.error.code).toBe('CYCLE_DETECTED');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, spinup_ms: 520, status: 'completed' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('completed');
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, spinup_ms: 400 });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/prod/autonomous-agent/runs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const limitedRes = await request(app)
      .get('/api/v2/prod/autonomous-agent/runs')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
