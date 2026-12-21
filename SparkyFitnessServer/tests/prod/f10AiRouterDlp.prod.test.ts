import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  F10AiRouterDlpRepository,
  redactSensitivePii,
  selectParetoModel,
  type F10AiRoutingTraceRow,
} from '../../ai/router/f10AiRouterDlpRepository.js';
import { createF10AiRouterDlpRouter } from '../../routes/v2/f10AiRouterDlpRoutes.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const API_KEY_A = 'sf_f10_prod_key_member_alpha_2026';
const API_KEY_RO = 'sf_f10_prod_key_readonly_alpha_2026';
const SIGNING_SECRET = 'sparky-fitness-f10-test-signing-secret-2026';

function createMockSqlClient(state: {
  traces: F10AiRoutingTraceRow[];
  queries: string[];
}): DbClientLike {
  return {
    async query(sql: string, params: unknown[] = []) {
      state.queries.push(sql);
      const normalized = sql.trim().toUpperCase();

      if (normalized.startsWith('SELECT')) {
        if (sql.includes('idempotency_key = $2')) {
          const match = state.traces.find(
            (row) =>
              row.tenant_id === String(params[0]) &&
              row.idempotency_key === String(params[1]) &&
              row.deleted_at === null
          );
          return {
            rows: match ? [match as unknown as Record<string, unknown>] : [],
          };
        }
        if (sql.includes('WHERE id = $1 AND tenant_id = $2')) {
          const match = state.traces.find(
            (row) =>
              row.id === String(params[0]) &&
              row.tenant_id === String(params[1]) &&
              row.deleted_at === null
          );
          return {
            rows: match ? [match as unknown as Record<string, unknown>] : [],
          };
        }
        if (sql.includes('FROM public.r14_f10_ai_routing_traces')) {
          const limit = Number(params[1] ?? 50);
          const rows = state.traces
            .filter(
              (row) =>
                row.tenant_id === String(params[0]) && row.deleted_at === null
            )
            .slice(0, limit)
            .map((row) => row as unknown as Record<string, unknown>);
          return { rows };
        }
        return { rows: [] };
      }

      if (normalized.startsWith('INSERT')) {
        const now = new Date().toISOString();
        const row: F10AiRoutingTraceRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          task_type: String(params[2]),
          sanitized_prompt: String(params[3]),
          pii_redaction_count: Number(params[4]),
          pii_categories: JSON.parse(String(params[5])) as string[],
          selected_model: String(params[6]),
          latency_budget_ms: Number(params[7]),
          max_cost_microusd: Number(params[8]),
          estimated_cost_microusd: Number(params[9]),
          degraded_fallback: Boolean(params[10]),
          status: String(params[11]),
          version: 1,
          metadata_json: JSON.parse(String(params[12])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[13]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        state.traces.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }

      if (normalized.startsWith('UPDATE')) {
        if (sql.includes('SET deleted_at = NOW()')) {
          const match = state.traces.find(
            (row) =>
              row.id === String(params[0]) &&
              row.tenant_id === String(params[1]) &&
              row.deleted_at === null
          );
          if (!match) {
            return { rows: [] };
          }
          match.deleted_at = new Date().toISOString();
          match.status = 'deleted';
          return { rows: [{ id: match.id }] };
        }

        const match = state.traces.find(
          (row) =>
            row.id === String(params[0]) &&
            row.tenant_id === String(params[1]) &&
            row.version === Number(params[2]) &&
            row.deleted_at === null
        );
        if (!match) {
          return { rows: [] };
        }
        if (params[3] !== null) match.status = String(params[3]);
        if (params[4] !== null) match.selected_model = String(params[4]);
        if (params[5] !== null) {
          match.metadata_json = JSON.parse(String(params[5])) as Record<
            string,
            unknown
          >;
        }
        match.audit_checksum = String(params[6]);
        match.version += 1;
        match.updated_at = new Date().toISOString();
        return { rows: [match as unknown as Record<string, unknown>] };
      }

      return { rows: [] };
    },
    release() {},
  };
}

function buildTestApp(maxTokens = 30) {
  const state = {
    traces: [] as F10AiRoutingTraceRow[],
    queries: [] as string[],
  };

  const apiKeyLookup = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(API_KEY_A),
      {
        id: 'key-f10-member',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(API_KEY_RO),
      {
        id: 'key-f10-readonly',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);

  const authDbExecutor: AuthDbExecutor = {
    async query(_sql, params) {
      const keyHash = typeof params?.[0] === 'string' ? params[0] : '';
      const matched = apiKeyLookup.get(keyHash);
      return { rows: matched ? [matched] : [] };
    },
  };

  const repo = new F10AiRouterDlpRepository(async () =>
    createMockSqlClient(state)
  );
  const resilience = new TenantResilienceController({
    maxTokens,
    refillPerSec: 0,
  });
  const router = createF10AiRouterDlpRouter({
    repository: repo,
    authDbExecutor,
    signingSecret: SIGNING_SECRET,
    resilience,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/ai-router-dlp', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r38-unified-ai-router-dlp-guardrails',
    router
  );
  return { app, state, resilience };
}

describe('R14-F10 R38 Unified AI Router & DLP Guardrails (Exact 100% Production)', () => {
  it('redacts email, SSN, phone, and API keys deterministically and selects Pareto-optimal models', () => {
    const dlp = redactSensitivePii(
      'Contact jane.doe@example.com, SSN 123-45-6789, phone 555-867-5309, key sk-1234567890abcdef1234'
    );
    expect(dlp.redactions).toBe(4);
    expect(dlp.categories).toEqual(
      expect.arrayContaining(['email', 'ssn', 'phone', 'api_key'])
    );
    expect(dlp.sanitized).not.toContain('jane.doe@example.com');
    expect(dlp.sanitized).not.toContain('123-45-6789');
    expect(dlp.sanitized).not.toContain('555-867-5309');
    expect(dlp.sanitized).not.toContain('sk-1234567890abcdef1234');

    const proChoice = selectParetoModel('reasoning', 3000, 5000);
    expect(proChoice.model).toBe('gemini-2.5-pro');
    expect(proChoice.degradedFallback).toBe(false);

    const flashChoice = selectParetoModel('coaching', 1200, 1500);
    expect(flashChoice.model).toBe('gemini-2.5-flash');
    expect(flashChoice.degradedFallback).toBe(false);

    const degradedChoice = selectParetoModel('reasoning', 100, 100);
    expect(degradedChoice.model).toBe('gemini-2.5-flash-lite');
    expect(degradedChoice.degradedFallback).toBe(true);
  });

  it('enforces 401 on missing credentials or spoofable headers and 403 on read-only key or tenant mismatch', async () => {
    const { app } = buildTestApp();

    const unauth = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .send({ prompt: 'Summarize workout split' });
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .get('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .set('x-actor-roles', 'owner');
    expect(spoofed.status).toBe(401);

    const readOnlyWrite = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_RO)
      .send({ prompt: 'Plan macros' });
    expect(readOnlyWrite.status).toBe(403);

    const tenantMismatch = await request(app)
      .get('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatch.status).toBe(403);

    const bearerToken = signHmacToken(
      {
        sub: TENANT_A,
        tenantId: TENANT_A,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      SIGNING_SECRET
    );
    const healthRes = await request(app)
      .get('/api/v2/ai-router-dlp/healthz')
      .set('authorization', `Bearer ${bearerToken}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.feature).toBe('R14-F10');
    expect(healthRes.body.status).toBe('healthy');
  });

  it('rejects invalid Zod payloads (400), redacts PII before storage, deduplicates via Idempotency-Key, and enforces optimistic locking + soft delete', async () => {
    const { app, state } = buildTestApp();

    const badPayload = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .send({ prompt: '', latency_budget_ms: 10 });
    expect(badPayload.status).toBe(400);

    const rawEmail = 'athlete.secret@vitatalent.io';
    const rawSsn = '987-65-4321';
    const createRes = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/r38-unified-ai-router-dlp-guardrails/traces'
      )
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'f10-trace-idem-1')
      .send({
        prompt: `Review VO2 max for ${rawEmail} with SSN ${rawSsn}`,
        task_type: 'reasoning',
        latency_budget_ms: 2500,
        max_cost_microusd: 5000,
        metadata: { channel: 'coach-portal' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.data.selected_model).toBe('gemini-2.5-pro');
    expect(createRes.body.data.pii_redaction_count).toBe(2);
    expect(createRes.body.data.sanitized_prompt).not.toContain(rawEmail);
    expect(createRes.body.data.sanitized_prompt).not.toContain(rawSsn);
    expect(createRes.body.data.sanitized_prompt).toContain('[REDACTED_EMAIL]');
    expect(createRes.body.data.sanitized_prompt).toContain('[REDACTED_SSN]');
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    expect(createRes.body.cloud_event.type).toBe(
      'com.vitatalent.r14.r38_unified_ai_router_dlp_guardrails.v1'
    );

    // Verify raw PII is completely absent from persisted DB row
    expect(state.traces).toHaveLength(1);
    expect(state.traces[0].sanitized_prompt).not.toContain(rawEmail);
    expect(state.traces[0].sanitized_prompt).not.toContain(rawSsn);

    const traceId = createRes.body.data.id as string;

    // Idempotent replay returns 200 without duplicating row
    const replayRes = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'f10-trace-idem-1')
      .send({
        prompt: `Review VO2 max for ${rawEmail} with SSN ${rawSsn}`,
        task_type: 'reasoning',
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.data.id).toBe(traceId);
    expect(state.traces).toHaveLength(1);

    // List and get by ID
    const listRes = await request(app)
      .get('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const getRes = await request(app)
      .get(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.id).toBe(traceId);

    // Optimistic locking: 409 on stale version, 200 on matching version
    const stalePatch = await request(app)
      .patch(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A)
      .send({ expected_version: 99, status: 'completed' });
    expect(stalePatch.status).toBe(409);

    const okPatch = await request(app)
      .patch(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A)
      .send({ expected_version: 1, status: 'completed' });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.data.version).toBe(2);
    expect(okPatch.body.data.status).toBe('completed');

    // SSE stream for active trace
    const sseRes = await request(app)
      .get(`/api/v2/ai-router-dlp/traces/${traceId}/stream`)
      .set('x-api-key', API_KEY_A);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).toContain('event: dlp_audit');
    expect(sseRes.text).toContain('event: routing_decision');
    expect(sseRes.text).toContain('event: complete');

    // Soft delete + 404 non-resurrection
    const delRes = await request(app)
      .delete(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDelGet = await request(app)
      .get(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A);
    expect(afterDelGet.status).toBe(404);

    const afterDelPatch = await request(app)
      .patch(`/api/v2/ai-router-dlp/traces/${traceId}`)
      .set('x-api-key', API_KEY_A)
      .send({ expected_version: 2, status: 'routed' });
    expect(afterDelPatch.status).toBe(404);

    const afterDelStream = await request(app)
      .get(`/api/v2/ai-router-dlp/traces/${traceId}/stream`)
      .set('x-api-key', API_KEY_A);
    expect(afterDelStream.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting and circuit-breaker degraded fallback', async () => {
    const { app, resilience } = buildTestApp(1);

    resilience.setTenantDegraded(TENANT_A, true);
    const degradedHealth = await request(app)
      .get('/api/v2/ai-router-dlp/healthz')
      .set('x-api-key', API_KEY_A);
    expect(degradedHealth.status).toBe(200);
    expect(degradedHealth.body.status).toBe('degraded');

    const first = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'rl-f10-1')
      .send({
        prompt: 'Analyze recovery trend',
        task_type: 'reasoning',
        latency_budget_ms: 3000,
        max_cost_microusd: 5000,
      });
    expect(first.status).toBe(201);
    expect(first.body.data.selected_model).toBe('gemini-2.5-flash-lite');
    expect(first.body.data.degraded_fallback).toBe(true);

    const second = await request(app)
      .post('/api/v2/ai-router-dlp/traces')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'rl-f10-2')
      .send({
        prompt: 'Analyze recovery trend again',
        task_type: 'general',
      });
    expect(second.status).toBe(429);
  });
});
