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
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF33I18nComplianceRouter } from '../../routes/v2/f33I18nComplianceRoutes.js';
import {
  F33I18nComplianceRepository,
  type F33I18nOverrideBundleRow,
  F33_MAX_BUNDLE_GZIP_BYTES,
  deriveLocaleDirection,
} from '../../ux/i18n/f33I18nComplianceRepository.js';

const TEST_SECRET =
  'test-batch7-f33-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111133';
const TENANT_B = '22222222-2222-4222-8222-222222222233';
const WRITE_KEY = 'sk_live_f33_write_key_001';

function createMockDbHarness() {
  const rows: F33I18nOverrideBundleRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f33-a',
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
          'FROM public.rj_sparky_fitness_i18n_override_bundles_f33'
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
          'INSERT INTO public.rj_sparky_fitness_i18n_override_bundles_f33'
        )
      ) {
        const now = new Date().toISOString();
        const row: F33I18nOverrideBundleRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          locale_code: String(params[2]),
          direction: String(params[3]),
          region_compliance_profile: String(params[4]),
          bundle_gzip_bytes: Number(params[5]),
          bundle_sha256: String(params[6]),
          status: String(params[7]),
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
        sql.includes(
          'FROM public.rj_sparky_fitness_i18n_override_bundles_f33'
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
          'FROM public.rj_sparky_fitness_i18n_override_bundles_f33'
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
          'UPDATE public.rj_sparky_fitness_i18n_override_bundles_f33'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          status,
          direction,
          regionProfile,
          bundleGzipBytes,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          string | null,
          string | null,
          number | null,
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
        if (status !== null) target.status = status;
        if (direction !== null) target.direction = direction;
        if (regionProfile !== null)
          target.region_compliance_profile = regionProfile;
        if (bundleGzipBytes !== null)
          target.bundle_gzip_bytes = bundleGzipBytes;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_i18n_override_bundles_f33'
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
  const repo = new F33I18nComplianceRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/i18n-compliance',
    createF33I18nComplianceRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F33 Full i18n, RTL & Regional Compliance Pack', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/i18n-compliance/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F33');
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/i18n-compliance/bundles')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({ locale_code: 'ar-SA' });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid Zod bundle payloads with 400', async () => {
    const { app } = buildTestApp();
    const shortLocale = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .send({ locale_code: 'x' });
    expect(shortLocale.status).toBe(400);

    const negativeBytes = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .send({ locale_code: 'en-US', bundle_gzip_bytes: -10 });
    expect(negativeBytes.status).toBe(400);
  });

  it('auto-detects RTL for Arabic/Hebrew/Persian/Urdu and LTR for other locales', () => {
    expect(deriveLocaleDirection('ar-SA')).toBe('rtl');
    expect(deriveLocaleDirection('he-IL')).toBe('rtl');
    expect(deriveLocaleDirection('fa')).toBe('rtl');
    expect(deriveLocaleDirection('ur_PK')).toBe('rtl');
    expect(deriveLocaleDirection('en-US')).toBe('ltr');
    expect(deriveLocaleDirection('en-US', 'rtl')).toBe('rtl');
  });

  it('creates RTL bundle with <15KB SLA, SHA-256 checksums, idempotency replay, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f33-ar-1')
      .send({
        locale_code: 'ar-SA',
        region_compliance_profile: 'pdpl-ksa',
        bundle_gzip_bytes: 8_192,
        overrides: { welcome: 'مرحبا' },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.direction).toBe('rtl');
    expect(createRes.body.item.status).toBe('published');
    expect(createRes.body.item.bundle_sha256).toHaveLength(64);
    expect(createRes.body.item.audit_checksum).toHaveLength(64);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f33-ar-1')
      .send({ locale_code: 'ar-SA' });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
  });

  it('lists and fetches bundles while flagging >=15KB bundles as sla_breach', async () => {
    const { app } = buildTestApp();
    const oversized = await request(app)
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY)
      .send({
        locale_code: 'fr-FR',
        region_compliance_profile: 'gdpr',
        bundle_gzip_bytes: F33_MAX_BUNDLE_GZIP_BYTES,
      });

    expect(oversized.status).toBe(201);
    expect(oversized.body.item.direction).toBe('ltr');
    expect(oversized.body.item.status).toBe('sla_breach');
    expect(oversized.body.sla_met).toBe(false);

    const listRes = await request(app)
      .get('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const id = oversized.body.item.id as string;
    const getRes = await request(app)
      .get(`/api/v2/prod/i18n-compliance/bundles/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);
    expect(getRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking (409), soft delete non-resurrection (404), and SSE streaming', async () => {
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
      .post('/api/v2/prod/i18n-compliance/bundles')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        locale_code: 'he-IL',
        region_compliance_profile: 'gdpr',
        bundle_gzip_bytes: 5_120,
      });
    const id = created.body.item.id as string;
    expect(created.body.item.direction).toBe('rtl');

    const sseRes = await request(app)
      .get(`/api/v2/prod/i18n-compliance/bundles/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: i18n.bundle_loaded');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/i18n-compliance/bundles/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'draft' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/i18n-compliance/bundles/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'published' });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/i18n-compliance/bundles/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);

    const afterDel = await request(app)
      .get(`/api/v2/prod/i18n-compliance/bundles/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/i18n-compliance/bundles')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
