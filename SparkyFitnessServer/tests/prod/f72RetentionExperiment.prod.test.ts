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
  type F72ExperimentStatus,
  type F72RetentionExperimentRow,
  F72RetentionExperimentRepository,
} from '../../experiments/retention/f72RetentionExperimentRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF72RetentionExperimentRouter } from '../../routes/v2/f72RetentionExperimentRoutes.js';

const TEST_SECRET =
  'test-batch15-f72-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111172';
const WRITE_KEY = 'sk_live_f72_write_key_001';

function createMockDbHarness() {
  const rows: F72RetentionExperimentRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f72-a',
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
        const row: F72RetentionExperimentRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          experiment_key: String(params[2]),
          cohort_anonymized: Boolean(params[3]),
          global_frequency_cap_per_day: Number(params[4]),
          experiments_per_quarter: Number(params[5]),
          free_to_pro_lift_pct: Number(params[6]),
          experiment_digest: String(params[7]),
          status: String(params[8]) as F72ExperimentStatus,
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
        sql.includes(
          'UPDATE public.rj_sparky_fitness_retention_experiments_f72'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          globalFrequencyCapPerDay,
          experimentsPerQuarter,
          freeToProLiftPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          number | null,
          number | null,
          F72ExperimentStatus | null,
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
        if (globalFrequencyCapPerDay !== null) {
          found.global_frequency_cap_per_day = globalFrequencyCapPerDay;
        }
        if (experimentsPerQuarter !== null) {
          found.experiments_per_quarter = experimentsPerQuarter;
        }
        if (freeToProLiftPct !== null) {
          found.free_to_pro_lift_pct = freeToProLiftPct;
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
    '/api/v2/prod/retention-experiments',
    createF72RetentionExperimentRouter({
      repository: new F72RetentionExperimentRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F72 R16 Behavioral & Retention Experiment Lab (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/retention-experiments/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F72');
    expect(health.body.schema).toBe('experiments.retention_lab.v1');
    expect(health.body.sla_target).toBe('>= 20 experiments/qtr');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/retention-experiments');
    expect(unauth.status).toBe(401);
  });

  it('rejects non-anonymized cohort (400) and daily frequency cap > 3 (400)', async () => {
    const app = buildApp();
    const nonAnon = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .send({
        experiment_key: 'exp_streak_nudge_v1',
        cohort_anonymized: false,
        global_frequency_cap_per_day: 2,
      });
    expect(nonAnon.status).toBe(400);
    expect(nonAnon.body.error.code).toBe('ANONYMIZED_COHORT_REQUIRED');

    const capExceeded = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .send({
        experiment_key: 'exp_push_cadence_v2',
        cohort_anonymized: true,
        global_frequency_cap_per_day: 4,
      });
    expect(capExceeded.status).toBe(400);
    expect(capExceeded.body.error.code).toBe('FREQUENCY_CAP_EXCEEDED');
  });

  it('creates retention experiment with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      experiment_key: 'exp_paywall_timing_v3',
      cohort_anonymized: true,
      global_frequency_cap_per_day: 2,
      experiments_per_quarter: 24,
      free_to_pro_lift_pct: 4.5,
      metadata: { channel: 'in_app' },
    };

    const created = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f72-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('running');
    expect(created.body.item.experiment_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.retention_experiment_lab.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f72-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when experiments_per_quarter is below 20', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .send({
        experiment_key: 'exp_onboarding_v1',
        cohort_anonymized: true,
        global_frequency_cap_per_day: 3,
        experiments_per_quarter: 12,
        free_to_pro_lift_pct: 1.8,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY)
      .send({
        experiment_key: 'exp_coach_cta_v4',
        cohort_anonymized: true,
        global_frequency_cap_per_day: 1,
        experiments_per_quarter: 22,
        free_to_pro_lift_pct: 3.2,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/retention-experiments/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, free_to_pro_lift_pct: 5.1 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/retention-experiments/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, free_to_pro_lift_pct: 2.0 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/retention-experiments/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/retention-experiments/${id}`)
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
      .get('/api/v2/prod/retention-experiments/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: retention_experiment_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/retention-experiments')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
