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
import { createF70InjurySubstitutionRouter } from '../../routes/v2/f70InjurySubstitutionRoutes.js';
import {
  F70InjurySubstitutionRepository,
  type F70InjurySubstitutionRow,
  type F70SubstitutionStatus,
} from '../../training/injury/f70InjurySubstitutionRepository.js';

const TEST_SECRET =
  'test-batch14-f70-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111170';
const WRITE_KEY = 'sk_live_f70_write_key_001';

function createMockDbHarness() {
  const rows: F70InjurySubstitutionRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f70-a',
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
        const row: F70InjurySubstitutionRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          affected_joint: String(params[2]),
          pain_severity_score: Number(params[3]),
          original_exercise: String(params[4]),
          substituted_exercise: String(params[5]),
          plan_continuity_pct: Number(params[6]),
          non_diagnostic_acknowledged: Boolean(params[7]),
          doctor_referral_triggered: Boolean(params[8]),
          biomechanics_digest: String(params[9]),
          status: String(params[10]) as F70SubstitutionStatus,
          version: 1,
          payload_json: JSON.parse(String(params[11])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[12]),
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
        sql.includes('UPDATE public.rj_sparky_fitness_injury_substitutions_f70')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          substitutedExercise,
          planContinuityPct,
          painSeverityScore,
          doctorReferralTriggered,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          number | null,
          boolean | null,
          F70SubstitutionStatus | null,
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
        if (substitutedExercise !== null) {
          found.substituted_exercise = substitutedExercise;
        }
        if (planContinuityPct !== null) {
          found.plan_continuity_pct = planContinuityPct;
        }
        if (painSeverityScore !== null) {
          found.pain_severity_score = painSeverityScore;
        }
        if (doctorReferralTriggered !== null) {
          found.doctor_referral_triggered = doctorReferralTriggered;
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
    '/api/v2/prod/injury-substitutions',
    createF70InjurySubstitutionRouter({
      repository: new F70InjurySubstitutionRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F70 Injury-Aware Workout Auto-Substitution (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/injury-substitutions/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F70');
    expect(health.body.schema).toBe('training.injury_workout_substitution.v1');
    expect(health.body.sla_target).toBe('>= 85% plan continuity');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/injury-substitutions');
    expect(unauth.status).toBe(401);
  });

  it('rejects missing non-diagnostic acknowledgement (400 NON_DIAGNOSTIC_GUARD_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY)
      .send({
        affected_joint: 'left_knee',
        pain_severity_score: 4,
        original_exercise: 'barbell_back_squat',
        substituted_exercise: 'box_squat',
        plan_continuity_pct: 90,
        non_diagnostic_acknowledged: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NON_DIAGNOSTIC_GUARD_REQUIRED');
  });

  it('creates substitution with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      affected_joint: 'right_shoulder',
      pain_severity_score: 3,
      original_exercise: 'overhead_barbell_press',
      substituted_exercise: 'landmine_press',
      plan_continuity_pct: 92,
      non_diagnostic_acknowledged: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f70-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.doctor_referral_triggered).toBe(false);
    expect(created.body.item.status).toBe('substituted');
    expect(created.body.item.biomechanics_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.injury_workout_substitution.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f70-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('triggers doctor referral when pain_severity_score >= 7', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY)
      .send({
        affected_joint: 'lumbar_spine',
        pain_severity_score: 8,
        original_exercise: 'conventional_deadlift',
        substituted_exercise: 'rest_and_mobility',
        plan_continuity_pct: 50,
        non_diagnostic_acknowledged: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.item.doctor_referral_triggered).toBe(true);
    expect(res.body.item.status).toBe('refer_doctor');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY)
      .send({
        affected_joint: 'left_ankle',
        pain_severity_score: 2,
        original_exercise: 'box_jump',
        substituted_exercise: 'step_up',
        plan_continuity_pct: 88,
        non_diagnostic_acknowledged: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/injury-substitutions/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, substituted_exercise: 'sled_push' });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/injury-substitutions/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, substituted_exercise: 'stale_move' });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/injury-substitutions/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/injury-substitutions/${id}`)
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
      .get('/api/v2/prod/injury-substitutions/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: injury_substitution_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/injury-substitutions')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
