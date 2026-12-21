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
} from '../../middleware/prodAuthGuard.js';
import {
  type F69Glp1ProteinGuardRow,
  F69Glp1ProteinGuardRepository,
  type F69GuardStatus,
} from '../../nutrition/glp1/f69Glp1ProteinGuardRepository.js';
import { createF69Glp1ProteinGuardRouter } from '../../routes/v2/f69Glp1ProteinGuardRoutes.js';

const TEST_SECRET =
  'test-batch14-f69-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111169';
const WRITE_KEY = 'sk_live_f69_write_key_001';

function createMockDbHarness() {
  const rows: F69Glp1ProteinGuardRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f69-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['coach'] }),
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
        return { rows: [{ id: uid, role: 'coach', is_active: true }] };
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
        const row: F69Glp1ProteinGuardRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          protein_g_per_kg: Number(params[2]),
          resistance_sessions_per_week: Number(params[3]),
          non_prescribing_wellness_only: Boolean(params[4]),
          r38_low_appetite_meals_enabled: Boolean(params[5]),
          guard_digest: String(params[6]),
          compliance_hmac: String(params[7]),
          status: String(params[8]) as F69GuardStatus,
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
        sql.includes('UPDATE public.rj_sparky_fitness_glp1_protein_guard_f69')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          proteinGPerKg,
          resistanceSessionsPerWeek,
          r38LowAppetiteMealsEnabled,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          boolean | null,
          F69GuardStatus | null,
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
        if (proteinGPerKg !== null) found.protein_g_per_kg = proteinGPerKg;
        if (resistanceSessionsPerWeek !== null) {
          found.resistance_sessions_per_week = resistanceSessionsPerWeek;
        }
        if (r38LowAppetiteMealsEnabled !== null) {
          found.r38_low_appetite_meals_enabled = r38LowAppetiteMealsEnabled;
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
    '/api/v2/prod/glp1-protein-guard',
    createF69Glp1ProteinGuardRouter({
      repository: new F69Glp1ProteinGuardRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F69 GLP-1 Muscle-Preservation & Protein Guard (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/glp1-protein-guard/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F69');
    expect(health.body.schema).toBe('nutrition.glp1_protein_guard.v1');
    expect(health.body.sla_target).toBe('> 1.6 g/kg protein hit');
    expect(health.body.boundary).toBe('non_prescribing_wellness_only');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/glp1-protein-guard');
    expect(unauth.status).toBe(401);
  });

  it('rejects prescription advice (400 NON_RX_BOUNDARY_VIOLATION)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.9,
        non_prescribing_wellness_only: true,
        contains_prescription_advice: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NON_RX_BOUNDARY_VIOLATION');
  });

  it('requires non-prescribing wellness acknowledgement (400 NON_PRESCRIBING_ACK_REQUIRED)', async () => {
    const app = buildApp();
    const resFalse = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.8,
        non_prescribing_wellness_only: false,
      });
    expect(resFalse.status).toBe(400);
    expect(resFalse.body.error.code).toBe('NON_PRESCRIBING_ACK_REQUIRED');

    const resOmitted = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.8,
      });
    expect(resOmitted.status).toBe(400);
    expect(resOmitted.body.error.code).toBe('NON_PRESCRIBING_ACK_REQUIRED');
  });

  it('creates protein guard with HMAC-SHA256 + SHA-256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      protein_g_per_kg: 1.9,
      resistance_sessions_per_week: 4,
      non_prescribing_wellness_only: true,
      r38_low_appetite_meals_enabled: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f69-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('compliant');
    expect(created.body.item.guard_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.compliance_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.glp1_protein_guard.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f69-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks protein_alert when protein_g_per_kg is <= 1.6', async () => {
    const app = buildApp();
    const atBoundary = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.6,
        non_prescribing_wellness_only: true,
      });
    expect(atBoundary.status).toBe(201);
    expect(atBoundary.body.sla_met).toBe(false);
    expect(atBoundary.body.item.status).toBe('protein_alert');

    const below = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.2,
        non_prescribing_wellness_only: true,
      });
    expect(below.status).toBe(201);
    expect(below.body.sla_met).toBe(false);
    expect(below.body.item.status).toBe('protein_alert');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY)
      .send({
        protein_g_per_kg: 1.85,
        resistance_sessions_per_week: 3,
        non_prescribing_wellness_only: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/glp1-protein-guard/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, protein_g_per_kg: 2.0 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/glp1-protein-guard/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, protein_g_per_kg: 1.1 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/glp1-protein-guard/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/glp1-protein-guard/${id}`)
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
      .get('/api/v2/prod/glp1-protein-guard/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: glp1_protein_guard_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/glp1-protein-guard')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
