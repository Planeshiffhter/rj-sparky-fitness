import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F80AutonomousNlExecRepository,
  type F80AutonomousNlExecRow,
  type F80ExecStatus,
  type F80ToolAction,
} from '../../ai/autonomous/f80AutonomousNlExecRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF80AutonomousNlExecRouter } from '../../routes/v2/f80AutonomousNlExecRoutes.js';

const TEST_SECRET =
  'test-batch16-f80-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111180';
const WRITE_KEY = 'sk_live_f80_write_key_001';

function createMockDbHarness() {
  const rows: F80AutonomousNlExecRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f80-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['admin'] }),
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
        return { rows: [{ id: uid, role: 'admin', is_active: true }] };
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
        const row: F80AutonomousNlExecRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          tool_action: String(params[2]) as F80ToolAction,
          natural_language_intent: String(params[3]),
          r38_private_model_routed: Boolean(params[4]),
          r03_durable_cron_enabled: Boolean(params[5]),
          execution_latency_ms: Number(params[6]),
          exec_digest: String(params[7]),
          execution_hmac: String(params[8]),
          status: String(params[9]) as F80ExecStatus,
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
        sql.includes('UPDATE public.rj_sparky_fitness_autonomous_nl_exec_f80')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          executionLatencyMs,
          r03DurableCronEnabled,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          boolean | null,
          F80ExecStatus | null,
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
        if (executionLatencyMs !== null)
          found.execution_latency_ms = executionLatencyMs;
        if (r03DurableCronEnabled !== null)
          found.r03_durable_cron_enabled = r03DurableCronEnabled;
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
    '/api/v2/prod/autonomous-nl-execution',
    createF80AutonomousNlExecRouter({
      repository: new F80AutonomousNlExecRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F80 Autonomous Natural-Language AI Execution (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/autonomous-nl-execution/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F80');
    expect(health.body.status).toBe('ok');
    expect(health.body.degraded).toBe(false);
    expect(health.body.schema).toBe('ai.autonomous_nl_execution.v1');
    expect(health.body.sla_target).toBe('<= 2500ms execution latency');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/autonomous-nl-execution'
    );
    expect(unauth.status).toBe(401);
  });

  it('rejects executions not routed through R38 private model (403 PRIVATE_MODEL_ROUTING_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .send({
        tool_action: 'sync_garmin_biometrics',
        natural_language_intent: 'Sync my Garmin HRV and sleep biometrics now',
        r38_private_model_routed: false,
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PRIVATE_MODEL_ROUTING_REQUIRED');
  });

  it('rejects overly short natural language intents (400 INTENT_TOO_SHORT)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .send({
        tool_action: 'log_meal_photo_macros',
        natural_language_intent: '  hi  ',
        r38_private_model_routed: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INTENT_TOO_SHORT');
  });

  it('creates autonomous NL execution with HMAC-SHA256 and SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      tool_action: 'adapt_training_block',
      natural_language_intent:
        'Reduce next week threshold volume by 15 percent due to low HRV',
      r38_private_model_routed: true,
      r03_durable_cron_enabled: true,
      execution_latency_ms: 820,
    };

    const created = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f80-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('executed');
    expect(created.body.item.exec_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.execution_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.autonomous_nl_execution.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f80-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when execution_latency_ms exceeds 2500ms', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .send({
        tool_action: 'export_clinician_summary',
        natural_language_intent:
          'Generate 90-day recovery and metabolic summary PDF for clinician',
        r38_private_model_routed: true,
        execution_latency_ms: 2750,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY)
      .send({
        tool_action: 'trigger_ha_wellness_scene',
        natural_language_intent:
          'Activate evening wind-down Home Assistant wellness lighting scene',
        r38_private_model_routed: true,
        execution_latency_ms: 410,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/autonomous-nl-execution/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, r03_durable_cron_enabled: true });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/autonomous-nl-execution/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, execution_latency_ms: 500 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/autonomous-nl-execution/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/autonomous-nl-execution/${id}`)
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
      .get('/api/v2/prod/autonomous-nl-execution/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: autonomous_nl_exec_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/autonomous-nl-execution')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
