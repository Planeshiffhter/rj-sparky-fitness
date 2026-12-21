import { createHash, createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F49RosterStatus,
  type F49TrainerCoachRosterRow,
  type F49WeeklyCheckinCadence,
  PgTrainerCoachRepository,
} from '../../coaching/portal/f49TrainerCoachRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF49TrainerCoachRouter } from '../../routes/v2/f49TrainerCoachRoutes.js';

const TEST_SECRET =
  'test-batch10-f49-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111149';
const TENANT_B = '22222222-2222-4222-8222-222222222249';
const WRITE_KEY = 'sk_live_f49_write_key_001';

function createMockDbHarness() {
  const rows: F49TrainerCoachRosterRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f49-a',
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
          'FROM public.rj_sparky_fitness_trainer_coach_rosters_f49'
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
          'INSERT INTO public.rj_sparky_fitness_trainer_coach_rosters_f49'
        )
      ) {
        const now = new Date().toISOString();
        const row: F49TrainerCoachRosterRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          roster_name: String(params[2]),
          active_client_count: Number(params[3]),
          client_consent_granted: Boolean(params[4]),
          invite_token_sha256: String(params[5]),
          consent_acl_hmac: String(params[6]),
          weekly_checkin_cadence: String(params[7]) as F49WeeklyCheckinCadence,
          status: String(params[8]) as F49RosterStatus,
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
        sql.includes(
          'FROM public.rj_sparky_fitness_trainer_coach_rosters_f49'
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
          'FROM public.rj_sparky_fitness_trainer_coach_rosters_f49'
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
          'UPDATE public.rj_sparky_fitness_trainer_coach_rosters_f49'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          rosterName,
          activeClientCount,
          weeklyCheckinCadence,
          status,
          payloadJson,
          auditChecksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          number | null,
          F49WeeklyCheckinCadence | null,
          F49RosterStatus | null,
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
        if (rosterName !== null) target.roster_name = rosterName;
        if (activeClientCount !== null) {
          target.active_client_count = activeClientCount;
        }
        if (weeklyCheckinCadence !== null) {
          target.weekly_checkin_cadence = weeklyCheckinCadence;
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
        sql.includes(
          'UPDATE public.rj_sparky_fitness_trainer_coach_rosters_f49'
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
  const repo = new PgTrainerCoachRepository(harness.clientFactory, TEST_SECRET);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/trainer-coach-portal',
    createF49TrainerCoachRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F49 Multi-Tenant Personal Trainer & Coach Portal', () => {
  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/trainer-coach-portal')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        roster_name: 'Spoofed Roster',
        active_client_count: 30,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_spoof_001',
        weekly_checkin_cadence: 'weekly',
      });
    expect(spoofed.status).toBe(403);
  });

  it('enforces R22 Client-Consent ACL guard and returns 400 CLIENT_CONSENT_REQUIRED when client_consent_granted is false', async () => {
    const { app, harness } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .send({
        roster_name: 'No Consent Roster',
        active_client_count: 30,
        client_consent_granted: false,
        raw_invite_token: 'invite_raw_no_consent_001',
        weekly_checkin_cadence: 'weekly',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CLIENT_CONSENT_REQUIRED');
    expect(harness.rows).toHaveLength(0);
  });

  it('creates roster with 201, SHA-256 invite_token_sha256 (never persisting raw token), HMAC-SHA256 consent_acl_hmac, SLA flag, and CloudEvents 1.0', async () => {
    const { app, harness } = buildTestApp();
    const rawInviteToken = 'invite_coach_super_secret_token_xyz_987';
    const expectedTokenHash = createHash('sha256')
      .update(rawInviteToken)
      .digest('hex');
    const expectedConsentHmac = createHmac('sha256', TEST_SECRET)
      .update(
        `${TENANT_A}:Elite Strength Cohort:${expectedTokenHash}:true:weekly`
      )
      .digest('hex');

    const res = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f49-create-1')
      .send({
        roster_name: 'Elite Strength Cohort',
        active_client_count: 25,
        client_consent_granted: true,
        raw_invite_token: rawInviteToken,
        weekly_checkin_cadence: 'weekly',
        metadata: { region: 'apac', raw_invite_token: rawInviteToken },
      });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.item.tenant_id).toBe(TENANT_A);
    expect(res.body.item.status).toBe('active');
    expect(res.body.sla_met).toBe(true);
    expect(res.body.item.invite_token_sha256).toBe(expectedTokenHash);
    expect(res.body.item.consent_acl_hmac).toBe(expectedConsentHmac);
    expect(res.body.item.audit_checksum).toHaveLength(64);
    expect(JSON.stringify(res.body)).not.toContain(rawInviteToken);
    expect(JSON.stringify(harness.rows)).not.toContain(rawInviteToken);
    expect(res.body.event.specversion).toBe('1.0');
    expect(res.body.event.type).toBe(
      'com.vitatalent.r14.multi_tenant_trainer_coach_portal.v1'
    );
    expect(res.body.event.source).toBe('/api/v2/prod/trainer-coach-portal');
  });

  it('marks rosters below 25 active clients as sla_breach with sla_met=false', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .send({
        roster_name: 'Small Onboarding Cohort',
        active_client_count: 12,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_small_001',
        weekly_checkin_cadence: 'biweekly',
      });

    expect(res.status).toBe(201);
    expect(res.body.item.status).toBe('sla_breach');
    expect(res.body.sla_met).toBe(false);
  });

  it('replays duplicate requests with the same Idempotency-Key returning 200', async () => {
    const { app, harness } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f49-replay-1')
      .send({
        roster_name: 'Marathon Prep Team',
        active_client_count: 30,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_replay_001',
        weekly_checkin_cadence: 'daily',
      });
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f49-replay-1')
      .send({
        roster_name: 'Marathon Prep Team',
        active_client_count: 30,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_replay_001',
        weekly_checkin_cadence: 'daily',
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
      .post('/api/v2/prod/trainer-coach-portal')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        roster_name: 'Lock Test Cohort',
        active_client_count: 28,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_lock_001',
        weekly_checkin_cadence: 'weekly',
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/trainer-coach-portal/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'paused', active_client_count: 29 });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('paused');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/trainer-coach-portal/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'active' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft delete non-resurrection returning 404 on subsequent PATCH and DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY)
      .send({
        roster_name: 'Deletable Cohort',
        active_client_count: 26,
        client_consent_granted: true,
        raw_invite_token: 'invite_raw_delete_001',
        weekly_checkin_cadence: 'weekly',
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/trainer-coach-portal/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const patchAfterDel = await request(app)
      .patch(`/api/v2/prod/trainer-coach-portal/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'active' });
    expect(patchAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/trainer-coach-portal/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on GET /stream and enforces degraded mode, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/trainer-coach-portal/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: trainer_coach.snapshot');
    expect(sseRes.text).toContain('event: trainer_coach.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/trainer-coach-portal')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
