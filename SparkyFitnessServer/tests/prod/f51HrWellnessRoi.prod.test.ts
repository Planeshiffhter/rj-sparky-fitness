import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F51HrWellnessRoiRepository,
  type F51HrWellnessRoiRow,
} from '../../analytics/hr/f51HrWellnessRoiRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF51HrWellnessRoiRouter } from '../../routes/v2/f51HrWellnessRoiRoutes.js';

const TEST_SECRET =
  'test-batch11-f51-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111151';
const WRITE_KEY = 'sk_live_f51_write_key_001';

function createMockDbHarness() {
  const rows: F51HrWellnessRoiRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f51-a',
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
        const row: F51HrWellnessRoiRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          org_unit_label: String(params[2]),
          cohort_size: Number(params[3]),
          burnout_risk_index: Number(params[4]),
          projected_nrr_pct: Number(params[5]),
          estimated_roi_bps: Number(params[6]),
          aggregate_digest: String(params[7]),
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
      if (sql.includes('UPDATE public.rj_sparky_fitness_hr_wellness_roi_f51')) {
        const [
          id,
          tenantId,
          expectedVersion,
          burnoutRiskIndex,
          projectedNrrPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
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
        if (burnoutRiskIndex !== null) {
          found.burnout_risk_index = burnoutRiskIndex;
        }
        if (projectedNrrPct !== null) {
          found.projected_nrr_pct = projectedNrrPct;
        }
        if (status !== null) {
          found.status = status;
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
    '/api/v2/prod/hr-wellness-roi',
    createF51HrWellnessRoiRouter({
      repository: new F51HrWellnessRoiRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F51 HR Wellness ROI & Burnout Analytics (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/hr-wellness-roi/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F51');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/hr-wellness-roi');
    expect(unauth.status).toBe(401);
  });

  it('rejects k-anonymity violations (< 10 staff) and individual PII leaks', async () => {
    const app = buildApp();
    const smallCohort = await request(app)
      .post('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY)
      .send({
        org_unit_label: 'Tiny Team',
        cohort_size: 7,
        contains_individual_pii: false,
        burnout_risk_index: 42,
        projected_nrr_pct: 130,
      });
    expect(smallCohort.status).toBe(400);
    expect(smallCohort.body.error.code).toBe('K_ANONYMITY_VIOLATION');

    const piiLeak = await request(app)
      .post('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY)
      .send({
        org_unit_label: 'Engineering',
        cohort_size: 50,
        contains_individual_pii: true,
        burnout_risk_index: 38,
        projected_nrr_pct: 130,
      });
    expect(piiLeak.status).toBe(400);
    expect(piiLeak.body.error.code).toBe('PII_LEAK_BLOCKED');
  });

  it('creates anonymized ROI aggregate with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      org_unit_label: 'Global Engineering',
      cohort_size: 520,
      contains_individual_pii: false,
      burnout_risk_index: 29.5,
      projected_nrr_pct: 128,
      estimated_roi_bps: 21000,
    };

    const created = await request(app)
      .post('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f51-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('published');
    expect(created.body.item.aggregate_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f51-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY)
      .send({
        org_unit_label: 'Product Ops',
        cohort_size: 45,
        contains_individual_pii: false,
        burnout_risk_index: 33,
        projected_nrr_pct: 126,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/hr-wellness-roi/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, burnout_risk_index: 27 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/hr-wellness-roi/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, burnout_risk_index: 25 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/hr-wellness-roi/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/hr-wellness-roi/${id}`)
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
      .get('/api/v2/prod/hr-wellness-roi/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: hr_wellness_roi_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/hr-wellness-roi')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
