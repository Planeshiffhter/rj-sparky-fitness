import { createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientLike,
  TenantResilienceController,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import {
  type F50CorporateChallengeRow,
  PgCorporateChallengeRepository,
} from '../../corporate/challenges/f50CorporateChallengeRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF50CorporateChallengeRouter } from '../../routes/v2/f50CorporateChallengeRoutes.js';

const TEST_SECRET =
  'test-batch10-f50-secret-with-high-entropy-64-chars-0123456789abc';
const TENANT_A = '11111111-1111-4111-8111-111111111150';
const TENANT_B = '22222222-2222-4222-8222-222222222250';
const WRITE_KEY = 'sk_live_f50_write_key_001';

function createMockDbHarness() {
  const rows: F50CorporateChallengeRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f50-a',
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
          'FROM public.rj_sparky_fitness_corporate_challenges_f50'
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
          'INSERT INTO public.rj_sparky_fitness_corporate_challenges_f50'
        )
      ) {
        const now = new Date().toISOString();
        const row: F50CorporateChallengeRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          challenge_name: String(params[2]),
          participant_count: Number(params[3]),
          participation_rate_pct: Number(params[4]),
          max_daily_steps_per_user: Number(params[5]),
          anti_cheat_verified: Boolean(params[6]),
          leaderboard_digest: String(params[7]),
          challenge_hmac: String(params[8]),
          status: String(params[9]),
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_corporate_challenges_f50'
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
          'FROM public.rj_sparky_fitness_corporate_challenges_f50'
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
          'UPDATE public.rj_sparky_fitness_corporate_challenges_f50'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          challengeName,
          participantCount,
          participationRatePct,
          maxDailyStepsPerUser,
          antiCheatVerified,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          number | null,
          number | null,
          boolean | null,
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
        if (challengeName !== null) target.challenge_name = challengeName;
        if (participantCount !== null)
          target.participant_count = participantCount;
        if (participationRatePct !== null)
          target.participation_rate_pct = participationRatePct;
        if (maxDailyStepsPerUser !== null)
          target.max_daily_steps_per_user = maxDailyStepsPerUser;
        if (antiCheatVerified !== null)
          target.anti_cheat_verified = antiCheatVerified;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_corporate_challenges_f50'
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
  const repo = new PgCorporateChallengeRepository(
    harness.clientFactory,
    TEST_SECRET
  );
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/corporate-challenges',
    createF50CorporateChallengeRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F50 Corporate Wellness Challenge Engine', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get(
      '/api/v2/prod/corporate-challenges/healthz'
    );
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F50');
    expect(res.body.schema).toBe('corporate.challenges.v1');
    expect(res.body.sla_target).toBe('> 58% participation rate');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/corporate-challenges')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        challenge_name: 'Q4 Step Sprint',
        participant_count: 25,
        participation_rate_pct: 64,
        max_daily_steps_per_user: 18000,
        anti_cheat_verified: true,
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects participant_count < 10 with 400 K_ANONYMITY_VIOLATION', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .send({
        challenge_name: 'Too Small Team',
        participant_count: 9,
        participation_rate_pct: 70,
        max_daily_steps_per_user: 15000,
        anti_cheat_verified: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('K_ANONYMITY_VIOLATION');
    expect(res.body.error.participant_count).toBe(9);
  });

  it('rejects max_daily_steps_per_user > 50000 or anti_cheat_verified=false with 400 ANTI_CHEAT_REJECTED', async () => {
    const { app } = buildTestApp();
    const overSteps = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .send({
        challenge_name: 'Step Anomaly',
        participant_count: 20,
        participation_rate_pct: 65,
        max_daily_steps_per_user: 50001,
        anti_cheat_verified: true,
      });
    expect(overSteps.status).toBe(400);
    expect(overSteps.body.error.code).toBe('ANTI_CHEAT_REJECTED');

    const unverified = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .send({
        challenge_name: 'Unverified Telemetry',
        participant_count: 20,
        participation_rate_pct: 65,
        max_daily_steps_per_user: 12000,
        anti_cheat_verified: false,
      });
    expect(unverified.status).toBe(400);
    expect(unverified.body.error.code).toBe('ANTI_CHEAT_REJECTED');
  });

  it('creates challenge with SHA-256 leaderboard_digest, HMAC-SHA256 challenge_hmac, SLA flag, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const expectedDigest = computeSha256Hex({
      tenantId: TENANT_A,
      challengeName: 'Spring Wellness Cup',
      participantCount: 42,
      participationRatePct: 68.5,
      maxDailyStepsPerUser: 24000,
      antiCheatVerified: true,
    });
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(`${TENANT_A}:Spring Wellness Cup:${expectedDigest}:42`)
      .digest('hex');

    const createRes = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f50-sla-active')
      .send({
        challenge_name: 'Spring Wellness Cup',
        participant_count: 42,
        participation_rate_pct: 68.5,
        max_daily_steps_per_user: 24000,
        anti_cheat_verified: true,
        payload_json: { department: 'engineering' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('active');
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.leaderboard_digest).toBe(expectedDigest);
    expect(createRes.body.item.challenge_hmac).toBe(expectedHmac);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.corporate_wellness_challenge_engine.v1'
    );
    expect(createRes.body.event.source).toBe(
      '/api/v2/prod/corporate-challenges'
    );

    const breachRes = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .send({
        challenge_name: 'Low Engagement Drive',
        participant_count: 15,
        participation_rate_pct: 58,
        max_daily_steps_per_user: 14000,
        anti_cheat_verified: true,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('replays identical response for duplicate Idempotency-Key', async () => {
    const { app } = buildTestApp();
    const firstRes = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f50-replay-1')
      .send({
        challenge_name: 'Summer Steps',
        participant_count: 30,
        participation_rate_pct: 72,
        max_daily_steps_per_user: 22000,
        anti_cheat_verified: true,
      });
    expect(firstRes.status).toBe(201);
    expect(firstRes.body.idempotent_replay).toBe(false);

    const replayRes = await request(app)
      .post('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f50-replay-1')
      .send({
        challenge_name: 'Summer Steps',
        participant_count: 30,
        participation_rate_pct: 72,
        max_daily_steps_per_user: 22000,
        anti_cheat_verified: true,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(firstRes.body.item.id);
  });

  it('enforces optimistic locking (200/409) on PATCH and soft-delete non-resurrection (404) on DELETE', async () => {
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
      .post('/api/v2/prod/corporate-challenges')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        challenge_name: 'Autumn Walk',
        participant_count: 18,
        participation_rate_pct: 61,
        max_daily_steps_per_user: 19000,
        anti_cheat_verified: true,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/corporate-challenges/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'completed' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('completed');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/corporate-challenges/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'active' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');

    const delOk = await request(app)
      .delete(`/api/v2/prod/corporate-challenges/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/corporate-challenges/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/corporate-challenges/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on /stream and enforces degraded fallback, 503 circuit breaker, and isolated 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/corporate-challenges/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: corporate_challenges.snapshot');
    expect(sseRes.text).toContain('event: corporate_challenges.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/corporate-challenges')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
