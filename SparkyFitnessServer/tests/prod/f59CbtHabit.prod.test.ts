import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F59CbtHabitRepository,
  type F59CbtHabitLoopRow,
  type F59HabitLoopStatus,
  type F59ToneVariant,
  computeHabitGraphDigest,
} from '../../coaching/cbt/f59CbtHabitRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF59CbtHabitRouter } from '../../routes/v2/f59CbtHabitRoutes.js';

const TEST_SECRET =
  'test-batch12-f59-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111159';
const TENANT_B = '22222222-2222-4222-8222-222222222259';
const WRITE_KEY = 'sk_live_f59_write_key_001';

function createMockDbHarness() {
  const rows: F59CbtHabitLoopRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f59-a',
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
        sql.includes('FROM public.rj_sparky_fitness_cbt_habit_loops_f59') &&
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
        sql.includes('INSERT INTO public.rj_sparky_fitness_cbt_habit_loops_f59')
      ) {
        const now = new Date().toISOString();
        const row: F59CbtHabitLoopRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          habit_cue_label: String(params[2]),
          tone_variant: String(params[3]) as F59ToneVariant,
          journal_e2ee_encrypted: Boolean(params[4]),
          weekend_binge_reduction_pct: Number(params[5]),
          habit_graph_digest: String(params[6]),
          nudge_hmac: String(params[7]),
          status: String(params[8]) as F59HabitLoopStatus,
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes('FROM public.rj_sparky_fitness_cbt_habit_loops_f59') &&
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
        sql.includes('FROM public.rj_sparky_fitness_cbt_habit_loops_f59') &&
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
        sql.includes('UPDATE public.rj_sparky_fitness_cbt_habit_loops_f59') &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          habitCueLabel,
          toneVariant,
          weekendBingeReductionPct,
          status,
          payloadJson,
          auditChecksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          F59ToneVariant | null,
          number | null,
          F59HabitLoopStatus | null,
          string | null,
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
        if (habitCueLabel !== null) target.habit_cue_label = habitCueLabel;
        if (toneVariant !== null) target.tone_variant = toneVariant;
        if (weekendBingeReductionPct !== null) {
          target.weekend_binge_reduction_pct = weekendBingeReductionPct;
        }
        if (status !== null) target.status = status;
        if (payloadJson !== null) {
          target.payload_json = JSON.parse(payloadJson) as Record<
            string,
            unknown
          >;
        }
        target.audit_checksum = auditChecksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes('UPDATE public.rj_sparky_fitness_cbt_habit_loops_f59') &&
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
    rows,
    authDb,
    clientFactory,
    triggerNextFailure: () => {
      failNextQuery = true;
    },
  };
}

function buildTestApp(maxTokens = 100) {
  const harness = createMockDbHarness();
  const repo = new F59CbtHabitRepository(harness.clientFactory, TEST_SECRET);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/cbt-habit-loops',
    createF59CbtHabitRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F59 Behavioral CBT & Habit-Loop Micro-Coach', () => {
  it('allows public GET /healthz and rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const health = await request(app).get(
      '/api/v2/prod/cbt-habit-loops/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.body.feature).toBe('R14-F59');
    expect(health.body.status).toBe('ok');

    const unauth = await request(app)
      .get('/api/v2/prod/cbt-habit-loops')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        habit_cue_label: 'Late night stress snacking',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 35,
      });
    expect(spoofed.status).toBe(403);
  });

  it('enforces R08 private journal E2EE guard returning 400 JOURNAL_E2EE_REQUIRED', async () => {
    const { app, harness } = buildTestApp();

    const unencrypted = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .send({
        habit_cue_label: 'Friday pizza craving',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: false,
        weekend_binge_reduction_pct: 40,
      });
    expect(unencrypted.status).toBe(400);
    expect(unencrypted.body.error.code).toBe('JOURNAL_E2EE_REQUIRED');

    const withPlaintext = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .send({
        habit_cue_label: 'Friday pizza craving',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        plaintext_journal: 'I felt anxious after work and ate ice cream',
        weekend_binge_reduction_pct: 40,
      });
    expect(withPlaintext.status).toBe(400);
    expect(withPlaintext.body.error.code).toBe('JOURNAL_E2EE_REQUIRED');
    expect(harness.rows).toHaveLength(0);
  });

  it('enforces R16 tone A/B guardrail returning 400 TONE_GUARDRAIL_BLOCKED for preachy or unsupported tones', async () => {
    const { app, harness } = buildTestApp();

    const preachy = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .send({
        habit_cue_label: 'Sunday brunch overeating',
        tone_variant: 'preachy',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 32,
      });
    expect(preachy.status).toBe(400);
    expect(preachy.body.error.code).toBe('TONE_GUARDRAIL_BLOCKED');

    const unknown = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .send({
        habit_cue_label: 'Sunday brunch overeating',
        tone_variant: 'drill_sergeant',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 32,
      });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('TONE_GUARDRAIL_BLOCKED');
    expect(harness.rows).toHaveLength(0);
  });

  it('creates habit loop with 201, >=30% binge reduction SLA, SHA-256 habit_graph_digest, HMAC-SHA256 nudge_hmac, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const expectedDigest = computeHabitGraphDigest({
      tenantId: TENANT_A,
      habitCueLabel: 'Evening boredom grazing',
      toneVariant: 'neutral_scientist',
      weekendBingeReductionPct: 38,
    });
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(
        `${TENANT_A}:Evening boredom grazing:neutral_scientist:true:${expectedDigest}`
      )
      .digest('hex');

    const res = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f59-create-1')
      .send({
        habit_cue_label: 'Evening boredom grazing',
        tone_variant: 'neutral_scientist',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 38,
        metadata: { cue_window: '21:00-23:00' },
      });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.item.tenant_id).toBe(TENANT_A);
    expect(res.body.item.status).toBe('active');
    expect(res.body.sla_met).toBe(true);
    expect(res.body.item.habit_graph_digest).toBe(expectedDigest);
    expect(res.body.item.nudge_hmac).toBe(expectedHmac);
    expect(res.body.item.audit_checksum).toHaveLength(64);
    expect(res.body.item.payload_json.plaintext_journal).toBeUndefined();
    expect(res.body.event.specversion).toBe('1.0');
    expect(res.body.event.type).toBe('com.vitatalent.r14.cbt_habit_loop.v1');
    expect(res.body.event.source).toBe('/api/v2/prod/cbt-habit-loops');

    const breachRes = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f59-sla-breach-1')
      .send({
        habit_cue_label: 'Weekend movie snacks',
        tone_variant: 'celebratory_peer',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 18,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.sla_met).toBe(false);
    expect(breachRes.body.item.status).toBe('sla_breach');
  });

  it('replays duplicate requests with the same Idempotency-Key returning 200', async () => {
    const { app, harness } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f59-replay-1')
      .send({
        habit_cue_label: 'Afternoon coffee pastry cue',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 33,
      });
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f59-replay-1')
      .send({
        habit_cue_label: 'Afternoon coffee pastry cue',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 33,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
    expect(harness.rows).toHaveLength(1);
  });

  it('enforces optimistic locking on PATCH returning 200 on match and 409 on version conflict', async () => {
    const { app } = buildTestApp();
    const bearer = signHmacToken(
      {
        sub: TENANT_A,
        tenantId: TENANT_A,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      TEST_SECRET
    );

    const created = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        habit_cue_label: 'Lock Test Cue',
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 35,
      });
    const id = created.body.item.id as string;

    const getRes = await request(app)
      .get(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);

    const patchOk = await request(app)
      .patch(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'paused' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('paused');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'active' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft delete non-resurrection returning 404 on subsequent GET, PATCH, and DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY)
      .send({
        habit_cue_label: 'Deletable Cue',
        tone_variant: 'celebratory_peer',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 42,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfterDel.status).toBe(404);

    const patchAfterDel = await request(app)
      .patch(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'active' });
    expect(patchAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/cbt-habit-loops/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on GET /stream and enforces degraded mode, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/cbt-habit-loops/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: cbt_habit_loop.snapshot');
    expect(sseRes.text).toContain('event: cbt_habit_loop.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/cbt-habit-loops')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
