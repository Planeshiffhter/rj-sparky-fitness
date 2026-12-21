import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F28GraphEntityStatus,
  type F28GraphSyncEntityRow,
  F28LightragGraphRepository,
  type GraphEdge,
} from '../../ai/graph-rag/f28LightragGraphRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF28LightragGraphRouter } from '../../routes/v2/f28LightragGraphRoutes.js';

const TEST_SECRET =
  'test-batch6-f28-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111128';
const TENANT_B = '22222222-2222-4222-8222-222222222228';
const WRITE_KEY = 'sk_live_f28_write_key_001';

function createMockDbHarness() {
  const rows: F28GraphSyncEntityRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f28-a',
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
        sql.includes('FROM public.rj_sparky_fitness_graph_sync_entities_f28') &&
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
          'INSERT INTO public.rj_sparky_fitness_graph_sync_entities_f28'
        )
      ) {
        const now = new Date().toISOString();
        const row: F28GraphSyncEntityRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          entity_key: String(params[2]),
          entity_type: String(params[3]),
          edges_json: JSON.parse(String(params[4])) as GraphEdge[],
          graph_digest: String(params[5]),
          query_p95_ms: Number(params[6]),
          status: String(params[7]) as F28GraphEntityStatus,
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
        sql.includes('FROM public.rj_sparky_fitness_graph_sync_entities_f28') &&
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
        sql.includes('FROM public.rj_sparky_fitness_graph_sync_entities_f28') &&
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
          'UPDATE public.rj_sparky_fitness_graph_sync_entities_f28'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          entityType,
          edgesRaw,
          graphDigest,
          queryP95Ms,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          string | null,
          string | null,
          number | null,
          F28GraphEntityStatus | null,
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
        if (entityType !== null) target.entity_type = entityType;
        if (edgesRaw !== null) {
          target.edges_json = JSON.parse(edgesRaw) as GraphEdge[];
        }
        if (graphDigest !== null) target.graph_digest = graphDigest;
        if (queryP95Ms !== null) target.query_p95_ms = queryP95Ms;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_graph_sync_entities_f28'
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
  const repo = new F28LightragGraphRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/lightrag-graph',
    createF28LightragGraphRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F28 LightRAG Multi-Hop Context Enrichment', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/lightrag-graph/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F28');
  });

  it('rejects unauthenticated requests (401) and spoofed tenant headers (403)', async () => {
    const { app } = buildTestApp();
    const unauthRes = await request(app)
      .get('/api/v2/prod/lightrag-graph/entities')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(unauthRes.status).toBe(401);

    const spoofRes = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        entity_key: 'exercise:squat',
        entity_type: 'exercise',
        edges: [],
        query_p95_ms: 85,
      });
    expect(spoofRes.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .send({ entity_key: '', query_p95_ms: -5 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects cyclic directed graphs with 400 CYCLE_DETECTED via Kahn DAG check', async () => {
    const { app } = buildTestApp();
    const cycleRes = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .send({
        entity_key: 'goal:hypertrophy',
        entity_type: 'goal',
        edges: [
          { from: 'goal:hypertrophy', to: 'program:ppl', relation: 'uses' },
          { from: 'program:ppl', to: 'exercise:squat', relation: 'includes' },
          {
            from: 'exercise:squat',
            to: 'goal:hypertrophy',
            relation: 'supports',
          },
        ],
        query_p95_ms: 95,
      });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.error.code).toBe('CYCLE_DETECTED');

    const selfLoopRes = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .send({
        entity_key: 'muscle:quads',
        entity_type: 'muscle',
        edges: [
          { from: 'muscle:quads', to: 'muscle:quads', relation: 'synergist' },
        ],
        query_p95_ms: 40,
      });
    expect(selfLoopRes.status).toBe(400);
    expect(selfLoopRes.body.error.code).toBe('CYCLE_DETECTED');
  });

  it('creates entity with < 200ms SLA check, SHA-256 digest, CloudEvents 1.0, and idempotency replay', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f28-1')
      .send({
        entity_key: 'exercise:barbell_squat',
        entity_type: 'exercise',
        edges: [
          {
            from: 'exercise:barbell_squat',
            to: 'muscle:quads',
            relation: 'targets',
          },
          {
            from: 'muscle:quads',
            to: 'recovery:lower_body',
            relation: 'impacts',
          },
        ],
        query_p95_ms: 142,
        metadata: { hop_depth: 2 },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('indexed');
    expect(createRes.body.item.graph_digest).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f28-1')
      .send({
        entity_key: 'exercise:barbell_squat',
        entity_type: 'exercise',
        edges: [],
        query_p95_ms: 142,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('lists and fetches graph entities for authenticated tenant', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY)
      .send({
        entity_key: 'nutrition:protein',
        entity_type: 'nutrient',
        edges: [
          {
            from: 'nutrition:protein',
            to: 'recovery:mps',
            relation: 'stimulates',
          },
        ],
        query_p95_ms: 120,
      });
    const id = created.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.items[0].id).toBe(id);

    const getRes = await request(app)
      .get(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.entity_key).toBe('nutrition:protein');
    expect(getRes.body.sla_met).toBe(true);
  });

  it('enforces SLA breach status, optimistic locking (409), cycle check on patch, soft delete (404), and SSE streaming', async () => {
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
      .post('/api/v2/prod/lightrag-graph/entities')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        entity_key: 'sleep:rem_cycle',
        entity_type: 'biomarker',
        edges: [],
        query_p95_ms: 245,
      });
    const id = created.body.item.id as string;
    expect(created.status).toBe(201);
    expect(created.body.item.status).toBe('sla_breach');
    expect(created.body.sla_met).toBe(false);

    const sseRes = await request(app)
      .get(`/api/v2/prod/lightrag-graph/entities/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: graph.entity');
    expect(sseRes.text).toContain('event: graph.done');

    const badPatch = await request(app)
      .patch(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        edges: [
          { from: 'sleep:rem_cycle', to: 'node:b', relation: 'links' },
          { from: 'node:b', to: 'sleep:rem_cycle', relation: 'loops' },
        ],
      });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('CYCLE_DETECTED');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, query_p95_ms: 110, status: 'indexed' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('indexed');
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, query_p95_ms: 90 });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/prod/lightrag-graph/entities/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const limitedRes = await request(app)
      .get('/api/v2/prod/lightrag-graph/entities')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
