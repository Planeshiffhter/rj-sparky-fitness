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
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF60FamilyPodRouter } from '../../routes/v2/f60FamilyPodRoutes.js';
import {
  type F60FamilyPodPlanRow,
  F60FamilyPodRepository,
} from '../../social/pods/f60FamilyPodRepository.js';

const TEST_SECRET =
  'test-batch12-f60-secret-with-high-entropy-64-chars-0123456789abc';
const TENANT_A = '11111111-1111-4111-8111-111111111160';
const TENANT_B = '22222222-2222-4222-8222-222222222260';
const WRITE_KEY = 'sk_live_f60_write_key_001';

function createMockDbHarness() {
  const rows: F60FamilyPodPlanRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f60-a',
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
        sql.includes('FROM public.rj_sparky_fitness_family_pod_plans_f60') &&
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
          'INSERT INTO public.rj_sparky_fitness_family_pod_plans_f60'
        )
      ) {
        const now = new Date().toISOString();
        const row: F60FamilyPodPlanRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          pod_name: String(params[2]),
          member_count: Number(params[3]),
          avg_members_per_pod: Number(params[4]),
          hide_weight_default: Boolean(params[5]),
          per_metric_acl_enabled: Boolean(params[6]),
          pod_acl_digest: String(params[7]),
          pod_acl_hmac: String(params[8]),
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
        sql.includes('FROM public.rj_sparky_fitness_family_pod_plans_f60') &&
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
        sql.includes('FROM public.rj_sparky_fitness_family_pod_plans_f60') &&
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
        sql.includes('UPDATE public.rj_sparky_fitness_family_pod_plans_f60') &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          podName,
          memberCount,
          avgMembersPerPod,
          hideWeightDefault,
          perMetricAclEnabled,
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
        if (podName !== null) target.pod_name = podName;
        if (memberCount !== null) target.member_count = memberCount;
        if (avgMembersPerPod !== null)
          target.avg_members_per_pod = avgMembersPerPod;
        if (hideWeightDefault !== null)
          target.hide_weight_default = hideWeightDefault;
        if (perMetricAclEnabled !== null)
          target.per_metric_acl_enabled = perMetricAclEnabled;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes('UPDATE public.rj_sparky_fitness_family_pod_plans_f60') &&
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
  const repo = new F60FamilyPodRepository(harness.clientFactory, TEST_SECRET);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/family-pod-plans',
    createF60FamilyPodRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F60 Family & Accountability Pod Plans', () => {
  it('returns 200 on healthz with Cache-Control: no-store and rejects unauthenticated requests with 401', async () => {
    const { app } = buildTestApp();
    const healthRes = await request(app).get(
      '/api/v2/prod/family-pod-plans/healthz'
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['cache-control']).toBe('no-store');
    expect(healthRes.body.feature).toBe('R14-F60');
    expect(healthRes.body.schema).toBe('social.family_pod_plans.v1');
    expect(healthRes.body.sla_target).toBe('>= 2.8 avg members per pod');

    const unauth = await request(app)
      .get('/api/v2/prod/family-pod-plans')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
  });

  it('rejects hide_weight_default=false or per_metric_acl_enabled=false with 400 GRANULAR_ACL_REQUIRED', async () => {
    const { app } = buildTestApp();
    const noHideWeight = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'family-pod-insecure-1',
        member_count: 3,
        avg_members_per_pod: 3.1,
        hide_weight_default: false,
        per_metric_acl_enabled: true,
      });
    expect(noHideWeight.status).toBe(400);
    expect(noHideWeight.body.error.code).toBe('GRANULAR_ACL_REQUIRED');
    expect(noHideWeight.body.error.pod_name).toBe('family-pod-insecure-1');

    const noPerMetric = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'family-pod-insecure-2',
        member_count: 3,
        avg_members_per_pod: 3.1,
        hide_weight_default: true,
        per_metric_acl_enabled: false,
      });
    expect(noPerMetric.status).toBe(400);
    expect(noPerMetric.body.error.code).toBe('GRANULAR_ACL_REQUIRED');
  });

  it('rejects member_count > 4 or < 1 with 400 SEAT_LIMIT_EXCEEDED', async () => {
    const { app } = buildTestApp();
    const overCap = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'oversized-pod',
        member_count: 5,
        avg_members_per_pod: 3.5,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    expect(overCap.status).toBe(400);
    expect(overCap.body.error.code).toBe('SEAT_LIMIT_EXCEEDED');
    expect(overCap.body.error.member_count).toBe(5);

    const underCap = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'empty-pod',
        member_count: 0,
        avg_members_per_pod: 2.8,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    expect(underCap.status).toBe(400);
    expect(underCap.body.error.code).toBe('SEAT_LIMIT_EXCEEDED');
  });

  it('creates family pod plan with >= 2.8 avg members SLA, SHA-256 pod_acl_digest, HMAC-SHA256 pod_acl_hmac, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const expectedDigest = computeSha256Hex({
      tenantId: TENANT_A,
      podName: 'morning-movers-pod',
      memberCount: 4,
      avgMembersPerPod: 3.2,
      hideWeightDefault: true,
      perMetricAclEnabled: true,
    });
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(`${TENANT_A}:morning-movers-pod:${expectedDigest}:4:3.2`)
      .digest('hex');

    const createRes = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f60-create-ok')
      .send({
        pod_name: 'morning-movers-pod',
        member_count: 4,
        avg_members_per_pod: 3.2,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
        payload_json: { tier: 'family_plus' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('active');
    expect(createRes.body.item.member_count).toBe(4);
    expect(createRes.body.item.avg_members_per_pod).toBe(3.2);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.item.pod_acl_digest).toBe(expectedDigest);
    expect(createRes.body.item.pod_acl_hmac).toBe(expectedHmac);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.family_accountability_pod_plan.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/family-pod-plans');

    const breachRes = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'duo-pod',
        member_count: 2,
        avg_members_per_pod: 2.1,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('replays identical response for duplicate Idempotency-Key', async () => {
    const { app } = buildTestApp();
    const firstRes = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f60-replay-1')
      .send({
        pod_name: 'weekend-walkers',
        member_count: 3,
        avg_members_per_pod: 2.9,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    expect(firstRes.status).toBe(201);
    expect(firstRes.body.idempotent_replay).toBe(false);

    const replayRes = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f60-replay-1')
      .send({
        pod_name: 'weekend-walkers',
        member_count: 3,
        avg_members_per_pod: 2.9,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(firstRes.body.item.id);
  });

  it('enforces optimistic locking conflict (409) on PATCH with stale expected_version', async () => {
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
      .post('/api/v2/prod/family-pod-plans')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        pod_name: 'strength-squad',
        member_count: 3,
        avg_members_per_pod: 3.0,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/family-pod-plans/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'paused' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('paused');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/family-pod-plans/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'active' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft-delete non-resurrection (404) on GET and repeated DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY)
      .send({
        pod_name: 'family-steps-pod',
        member_count: 4,
        avg_members_per_pod: 3.4,
        hide_weight_default: true,
        per_metric_acl_enabled: true,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/family-pod-plans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/family-pod-plans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/family-pod-plans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE snapshot and done events on GET /stream and enforces degraded fallback, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/family-pod-plans/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: family_pod_plans.snapshot');
    expect(sseRes.text).toContain('event: family_pod_plans.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/family-pod-plans')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
