import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F38StandaloneWebRepository,
  type F38StandaloneWebProfileRow,
  F38_ONBOARDING_SLA_SEC,
} from '../../apps/web/f38StandaloneWebRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF38StandaloneWebRouter } from '../../routes/v2/f38StandaloneWebRoutes.js';

const TEST_SECRET =
  'test-batch8-f38-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111138';
const TENANT_B = '22222222-2222-4222-8222-222222222238';
const WRITE_KEY = 'sk_live_f38_write_key_001';

function createMockDbHarness() {
  const rows: F38StandaloneWebProfileRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f38-a',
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
          'FROM public.rj_sparky_fitness_standalone_web_profiles_f38'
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
          'INSERT INTO public.rj_sparky_fitness_standalone_web_profiles_f38'
        )
      ) {
        const now = new Date().toISOString();
        const row: F38StandaloneWebProfileRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          workspace_slug: String(params[2]),
          sso_mode: String(params[3]),
          onboarding_sec: Number(params[4]),
          enabled_routes_json: JSON.parse(String(params[5])) as string[],
          wcag_aa_verified: Boolean(params[6]),
          shell_digest: String(params[7]),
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
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'FROM public.rj_sparky_fitness_standalone_web_profiles_f38'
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
          'FROM public.rj_sparky_fitness_standalone_web_profiles_f38'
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
          'UPDATE public.rj_sparky_fitness_standalone_web_profiles_f38'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          workspaceSlug,
          ssoMode,
          onboardingSec,
          enabledRoutesJson,
          wcagAaVerified,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          string | null,
          number | null,
          string | null,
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
        if (workspaceSlug !== null) target.workspace_slug = workspaceSlug;
        if (ssoMode !== null) target.sso_mode = ssoMode;
        if (onboardingSec !== null) target.onboarding_sec = onboardingSec;
        if (enabledRoutesJson !== null) {
          target.enabled_routes_json = JSON.parse(
            enabledRoutesJson
          ) as string[];
        }
        if (wcagAaVerified !== null) target.wcag_aa_verified = wcagAaVerified;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_standalone_web_profiles_f38'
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
  const repo = new F38StandaloneWebRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/standalone-web',
    createF38StandaloneWebRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F38 Standalone Web Application', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/standalone-web/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F38');
    expect(res.body.schema).toBe('apps.web.standalone.v1');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/standalone-web/profiles')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({ workspace_slug: 'acme-web' });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid Zod payloads with 400', async () => {
    const { app } = buildTestApp();
    const badSlug = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .send({ workspace_slug: 'x' });
    expect(badSlug.status).toBe(400);
    expect(badSlug.body.error.code).toBe('VALIDATION_ERROR');

    const badSso = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .send({ workspace_slug: 'acme-web', sso_mode: 'kerberos' });
    expect(badSso.status).toBe(400);
    expect(badSso.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects disallowed shell routes with 400 INVALID_SHELL_ROUTE', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .send({
        workspace_slug: 'acme-web',
        enabled_routes: ['/dashboard', '/admin-secret'],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SHELL_ROUTE');
    expect(res.body.error.invalid_routes).toEqual(['/admin-secret']);
  });

  it('creates profile with SHA-256 shell_digest, idempotent replay, and SLA breach detection', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f38-1')
      .send({
        workspace_slug: 'acme-web',
        sso_mode: 'passkey',
        onboarding_sec: 75,
        enabled_routes: ['/dashboard', '/workouts', '/privacy'],
        wcag_aa_verified: true,
        payload_json: { theme: 'dark' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('ready');
    expect(createRes.body.item.shell_digest).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.standalone_web_application.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/standalone-web');

    const replayRes = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f38-1')
      .send({ workspace_slug: 'acme-web' });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);

    const breachRes = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .send({
        workspace_slug: 'slow-onboarding',
        sso_mode: 'saml',
        onboarding_sec: F38_ONBOARDING_SLA_SEC,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking on PATCH returning 200 on match and 409 on mismatch', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY)
      .send({ workspace_slug: 'lock-test', sso_mode: 'oidc' });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/standalone-web/profiles/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'draft', sso_mode: 'local' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.sso_mode).toBe('local');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/standalone-web/profiles/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'ready' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('soft-deletes profiles and prevents resurrection with 404', async () => {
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
      .post('/api/v2/prod/standalone-web/profiles')
      .set('Authorization', `Bearer ${bearer}`)
      .send({ workspace_slug: 'delete-me' });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/standalone-web/profiles/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDelGet = await request(app)
      .get(`/api/v2/prod/standalone-web/profiles/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDelGet.status).toBe(404);

    const afterDelPatch = await request(app)
      .patch(`/api/v2/prod/standalone-web/profiles/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'ready' });
    expect(afterDelPatch.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, 503 circuit breaker, and SSE /stream', async () => {
    const { app, harness, resilience } = buildTestApp(3);

    const sseRes = await request(app)
      .get('/api/v2/prod/standalone-web/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: standalone_web.snapshot');
    expect(sseRes.text).toContain('event: standalone_web.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/standalone-web/profiles')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
