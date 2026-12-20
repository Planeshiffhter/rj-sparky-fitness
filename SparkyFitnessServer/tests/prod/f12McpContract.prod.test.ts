import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  createF12McpContractRouter,
  F12_CLOUD_EVENT_TYPE,
} from '../../routes/v2/f12McpContractRoutes.js';

const TEST_SECRET = 'r14-f12-mcp-contract-test-signing-secret-2026';

interface StoredInvocationRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  actor_id: string;
  tool_name: string;
  tool_version: string;
  schema_hash: string;
  input_payload: Record<string, unknown>;
  output_payload: Record<string, unknown> | null;
  approval_status: string;
  execution_status: string;
  requires_human_approval: boolean;
  approved_by: string | null;
  approval_reason: string | null;
  idempotency_key: string | null;
  request_hash: string;
  cloud_event_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockPgClientFactory(): DbClientFactory {
  const rows = new Map<string, StoredInvocationRow>();

  return async (_tenantId: string): Promise<DbClientLike> => ({
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('INSERT INTO public.r14_f12_mcp_tool_invocations')
      ) {
        const now = new Date().toISOString();
        const inputPayload =
          typeof params[6] === 'string'
            ? (JSON.parse(params[6]) as Record<string, unknown>)
            : {};
        const outputPayload =
          typeof params[7] === 'string'
            ? (JSON.parse(params[7]) as Record<string, unknown>)
            : null;
        const record: StoredInvocationRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          actor_id: String(params[2]),
          tool_name: String(params[3]),
          tool_version: String(params[4]),
          schema_hash: String(params[5]),
          input_payload: inputPayload,
          output_payload: outputPayload,
          approval_status: String(params[8]),
          execution_status: String(params[9]),
          requires_human_approval: Boolean(params[10]),
          approved_by: null,
          approval_reason: null,
          idempotency_key: typeof params[11] === 'string' ? params[11] : null,
          request_hash: String(params[12]),
          cloud_event_id: String(params[13]),
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.set(record.id, record);
        return { rows: [{ ...record }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const key = String(params[1]);
        const found = Array.from(rows.values()).find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const found = rows.get(id);
        if (
          !found ||
          found.tenant_id !== tenantId ||
          found.deleted_at !== null
        ) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ ...found }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0]);
        const limit = typeof params[1] === 'number' ? params[1] : 50;
        const list = Array.from(rows.values())
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: list, rowCount: list.length };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f12_mcp_tool_invocations') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const found = rows.get(id);
        if (
          !found ||
          found.tenant_id !== tenantId ||
          found.deleted_at !== null ||
          found.version !== expectedVersion
        ) {
          return { rows: [], rowCount: 0 };
        }
        const nextApproval =
          typeof params[3] === 'string' ? params[3] : found.approval_status;
        const nextExecution =
          typeof params[4] === 'string' ? params[4] : found.execution_status;
        const approvedBy =
          typeof params[5] === 'string' ? params[5] : found.approved_by;
        const approvalReason =
          typeof params[6] === 'string' ? params[6] : found.approval_reason;
        const outputPayload =
          typeof params[7] === 'string'
            ? (JSON.parse(params[7]) as Record<string, unknown>)
            : found.output_payload;

        const updated: StoredInvocationRow = {
          ...found,
          approval_status: nextApproval,
          execution_status: nextExecution,
          approved_by: approvedBy,
          approval_reason: approvalReason,
          output_payload: outputPayload,
          version: found.version + 1,
          updated_at: new Date().toISOString(),
        };
        rows.set(id, updated);
        return { rows: [{ ...updated }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f12_mcp_tool_invocations') &&
        normalized.includes('deleted_at = NOW()')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const found = rows.get(id);
        if (
          !found ||
          found.tenant_id !== tenantId ||
          found.deleted_at !== null
        ) {
          return { rows: [], rowCount: 0 };
        }
        const deleted: StoredInvocationRow = {
          ...found,
          deleted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        rows.set(id, deleted);
        return { rows: [{ id: deleted.id }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock pg client: ${normalized}`);
    },
    release(): void {
      // no-op for mock client
    },
  });
}

function buildTestHarness(options?: { maxTokens?: number }) {
  const apiKeyLookup = new Map<string, Record<string, unknown>>();
  const readOnlyApiKey = 'sfk_readonly_f12_test_key';
  const memberApiKey = 'sfk_member_f12_test_key';

  apiKeyLookup.set(sha256Hex(readOnlyApiKey), {
    id: 'key-ro-1',
    reference_id: 'tenant-alpha',
    permissions: JSON.stringify({ readOnly: true }),
    enabled: true,
    expires_at: null,
  });
  apiKeyLookup.set(sha256Hex(memberApiKey), {
    id: 'key-rw-1',
    reference_id: 'tenant-alpha',
    permissions: JSON.stringify({ roles: ['member'] }),
    enabled: true,
    expires_at: null,
  });

  const authDbExecutor: AuthDbExecutor = {
    async query(_sql: string, params: unknown[] = []) {
      const hash = typeof params[0] === 'string' ? params[0] : '';
      const row = apiKeyLookup.get(hash);
      return { rows: row ? [row] : [] };
    },
  };

  const resilience = new TenantResilienceController({
    maxTokens: options?.maxTokens ?? 50,
    refillPerSec: 0,
    failureThreshold: 3,
    windowMs: 30_000,
  });

  const router = createF12McpContractRouter({
    dbClientFactory: createMockPgClientFactory(),
    resilience,
    authOptions: {
      signingSecret: TEST_SECRET,
      dbExecutor: authDbExecutor,
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/mcp-contract', router);
  app.use(
    '/api/v2/rj_sparky_fitness/typed-mcp-server-tool-schema-contract',
    router
  );

  const memberToken = signHmacToken(
    {
      sub: 'tenant-alpha',
      tenantId: 'tenant-alpha',
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SECRET
  );

  const viewerToken = signHmacToken(
    {
      sub: 'tenant-alpha',
      tenantId: 'tenant-alpha',
      roles: ['viewer'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SECRET
  );

  const secondTenantToken = signHmacToken(
    {
      sub: 'tenant-beta',
      tenantId: 'tenant-beta',
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SECRET
  );

  return {
    app,
    memberToken,
    viewerToken,
    secondTenantToken,
    readOnlyApiKey,
    memberApiKey,
  };
}

describe('R14-F12 Typed MCP Server & Tool-Schema Contract (prod routes)', () => {
  it('returns 200 on /healthz with Cache-Control: no-store and registered tool contracts', async () => {
    const { app } = buildTestHarness();

    const res = await request(app).get('/api/v2/mcp-contract/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe('ok');
    expect(res.body.feature).toBe('R14-F12');
    expect(Array.isArray(res.body.tools)).toBe(true);
    expect(res.body.tools.length).toBeGreaterThanOrEqual(4);

    const aliasRes = await request(app).get(
      '/api/v2/rj_sparky_fitness/typed-mcp-server-tool-schema-contract/healthz'
    );
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.body.status).toBe('ok');
  });

  it('enforces 401 unauthenticated/spoofed headers and 403 forbidden roles/read-only keys/tenant mismatch', async () => {
    const { app, memberToken, viewerToken, readOnlyApiKey } =
      buildTestHarness();

    const unauth = await request(app).get('/api/v2/mcp-contract/invocations');
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-actor-roles', 'owner');
    expect(spoofed.status).toBe(401);

    const forbiddenViewer = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        tool_name: 'fitness.log_workout',
        arguments: { exercise_name: 'Rowing', duration_minutes: 25 },
      });
    expect(forbiddenViewer.status).toBe(403);

    const readOnlyWrite = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('x-api-key', readOnlyApiKey)
      .send({
        tool_name: 'fitness.log_workout',
        arguments: { exercise_name: 'Rowing', duration_minutes: 25 },
      });
    expect(readOnlyWrite.status).toBe(403);

    const tenantMismatch = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-tenant-id', 'tenant-other');
    expect(tenantMismatch.status).toBe(403);
  });

  it('returns 400 when MCP tool schema validation fails (unknown tool, missing required field, extra field)', async () => {
    const { app, memberToken } = buildTestHarness();

    const unknownTool = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        tool_name: 'system.drop_database',
        arguments: {},
      });
    expect(unknownTool.status).toBe(400);
    expect(unknownTool.body.error.code).toBe('INVALID_TOOL_SCHEMA');

    const invalidArgs = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        tool_name: 'fitness.log_workout',
        arguments: {
          exercise_name: 'Deadlift',
          duration_minutes: -10,
          unexpected_field: true,
        },
      });
    expect(invalidArgs.status).toBe(400);
    expect(invalidArgs.body.error.code).toBe('INVALID_TOOL_SCHEMA');
    expect(Array.isArray(invalidArgs.body.error.details)).toBe(true);
    expect(invalidArgs.body.error.details.length).toBeGreaterThanOrEqual(2);
  });

  it('creates invocation (201) with CloudEvent 1.0 and replays idempotently (200) on matching Idempotency-Key', async () => {
    const { app, memberApiKey } = buildTestHarness();

    const createRes = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('x-api-key', memberApiKey)
      .set('Idempotency-Key', 'idem-workout-001')
      .send({
        tool_name: 'fitness.log_workout',
        tool_version: '1.0.0',
        arguments: {
          exercise_name: 'Kettlebell Swings',
          duration_minutes: 30,
          intensity: 'high',
        },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.body.replayed).toBe(false);
    expect(createRes.body.invocation.approval_status).toBe('not_required');
    expect(createRes.body.invocation.execution_status).toBe('completed');
    expect(createRes.body.invocation.version).toBe(1);
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    expect(createRes.body.cloud_event.type).toBe(F12_CLOUD_EVENT_TYPE);

    const replayRes = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('x-api-key', memberApiKey)
      .set('Idempotency-Key', 'idem-workout-001')
      .send({
        tool_name: 'fitness.log_workout',
        tool_version: '1.0.0',
        arguments: {
          exercise_name: 'Kettlebell Swings',
          duration_minutes: 30,
          intensity: 'high',
        },
      });

    expect(replayRes.status).toBe(200);
    expect(replayRes.headers['x-idempotent-replay']).toBe('true');
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.invocation.id).toBe(createRes.body.invocation.id);
  });

  it('supports human-in-the-loop PATCH approval transition and returns 409 on optimistic lock conflict', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        tool_name: 'coaching.adjust_macro_targets',
        arguments: {
          target_calories: 2450,
          reason: 'Increase intake for marathon training block',
          protein_grams: 180,
        },
      });

    expect(created.status).toBe(201);
    expect(created.body.invocation.approval_status).toBe('pending_approval');
    expect(created.body.invocation.execution_status).toBe('awaiting_approval');
    const invocationId = String(created.body.invocation.id);

    const approved = await request(app)
      .patch(`/api/v2/mcp-contract/invocations/${invocationId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 1,
        approval_status: 'approved',
        approval_reason: 'Verified with athlete plan',
      });

    expect(approved.status).toBe(200);
    expect(approved.body.invocation.approval_status).toBe('approved');
    expect(approved.body.invocation.execution_status).toBe('completed');
    expect(approved.body.invocation.version).toBe(2);
    expect(approved.body.cloud_event.type).toBe(F12_CLOUD_EVENT_TYPE);

    const conflict = await request(app)
      .patch(`/api/v2/mcp-contract/invocations/${invocationId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 1,
        approval_status: 'rejected',
      });

    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('soft deletes invocation (200) and enforces 404 non-resurrection on subsequent requests', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        tool_name: 'nutrition.log_meal',
        arguments: { meal_name: 'Oatmeal Bowl', calories: 420 },
      });
    expect(created.status).toBe(201);
    const id = String(created.body.invocation.id);

    const del = await request(app)
      .delete(`/api/v2/mcp-contract/invocations/${id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ deleted: true, id });

    const getAfterDelete = await request(app)
      .get(`/api/v2/mcp-contract/invocations/${id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(getAfterDelete.status).toBe(404);

    const patchAfterDelete = await request(app)
      .patch(`/api/v2/mcp-contract/invocations/${id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ expected_version: 1, approval_status: 'approved' });
    expect(patchAfterDelete.status).toBe(404);

    const secondDelete = await request(app)
      .delete(`/api/v2/mcp-contract/invocations/${id}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(secondDelete.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limits without impacting isolated tenants', async () => {
    const { app, memberToken, secondTenantToken } = buildTestHarness({
      maxTokens: 2,
    });

    const r1 = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`);
    const r2 = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`);
    const r3 = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    const isolatedTenantRes = await request(app)
      .get('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${secondTenantToken}`);
    expect(isolatedTenantRes.status).toBe(200);
  });

  it('streams invocation snapshot and CloudEvent 1.0 over SSE on GET /invocations/:id/stream', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post('/api/v2/mcp-contract/invocations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        tool_name: 'account.export_health_data',
        arguments: { format: 'json', scope: 'all', include_notes: true },
      });
    expect(created.status).toBe(201);
    const id = String(created.body.invocation.id);

    const sseRes = await request(app)
      .get(`/api/v2/mcp-contract/invocations/${id}/stream`)
      .set('Authorization', `Bearer ${memberToken}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: invocation.snapshot');
    expect(sseRes.text).toContain('event: cloudevent');
    expect(sseRes.text).toContain(F12_CLOUD_EVENT_TYPE);
    expect(sseRes.text).toContain('event: stream.complete');
  });
});
