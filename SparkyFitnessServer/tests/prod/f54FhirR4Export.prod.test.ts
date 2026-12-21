import { createHash, createHmac, randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F54ExportMode,
  type F54ExportStatus,
  F54FhirR4ExportRepository,
  type F54FhirR4ExportRow,
  buildDeterministicFhirR4Bundle,
} from '../../clinical/fhir/f54FhirR4ExportRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF54FhirR4ExportRouter } from '../../routes/v2/f54FhirR4ExportRoutes.js';

const TEST_SECRET =
  'test-batch11-f54-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111154';
const TENANT_B = '22222222-2222-4222-8222-222222222254';
const WRITE_KEY = 'sk_live_f54_write_key_001';

function createMockDbHarness() {
  const rows: F54FhirR4ExportRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f54-a',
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
        sql.includes('FROM public.rj_sparky_fitness_fhir_r4_exports_f54') &&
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
        sql.includes('INSERT INTO public.rj_sparky_fitness_fhir_r4_exports_f54')
      ) {
        const now = new Date().toISOString();
        const row: F54FhirR4ExportRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          target_clinic_label: String(params[2]),
          export_mode: String(params[3]) as F54ExportMode,
          explicit_user_consent: Boolean(params[4]),
          resource_count: Number(params[5]),
          fhir_r4_valid: Boolean(params[6]),
          bundle_digest: String(params[7]),
          export_hmac: String(params[8]),
          status: String(params[9]) as F54ExportStatus,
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
        sql.includes('FROM public.rj_sparky_fitness_fhir_r4_exports_f54') &&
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
        sql.includes('FROM public.rj_sparky_fitness_fhir_r4_exports_f54') &&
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
        sql.includes('UPDATE public.rj_sparky_fitness_fhir_r4_exports_f54') &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          targetClinicLabel,
          status,
          payloadJson,
          auditChecksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          F54ExportStatus | null,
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
        if (targetClinicLabel !== null) {
          target.target_clinic_label = targetClinicLabel;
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
        sql.includes('UPDATE public.rj_sparky_fitness_fhir_r4_exports_f54') &&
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
  const repo = new F54FhirR4ExportRepository(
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
    '/api/v2/prod/fhir-r4-export',
    createF54FhirR4ExportRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F54 Opt-In HL7 FHIR R4 Export Bridge to R39', () => {
  it('allows public GET /healthz and rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const health = await request(app).get(
      '/api/v2/prod/fhir-r4-export/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.body.feature).toBe('R14-F54');
    expect(health.body.status).toBe('ok');

    const unauth = await request(app)
      .get('/api/v2/prod/fhir-r4-export')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        target_clinic_label: 'Spoofed Clinic',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 2,
      });
    expect(spoofed.status).toBe(403);
  });

  it('enforces explicit user consent guard and returns 400 CONSENT_REQUIRED when explicit_user_consent is false', async () => {
    const { app, harness } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .send({
        target_clinic_label: 'Mayo Clinic Bridge',
        export_mode: 'read_only_export',
        explicit_user_consent: false,
        resource_count: 3,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(harness.rows).toHaveLength(0);
  });

  it('enforces strict read-only scope guard and returns 400 READ_ONLY_SCOPE_REQUIRED when export_mode is not read_only_export', async () => {
    const { app, harness } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .send({
        target_clinic_label: 'Cleveland Clinic Bridge',
        export_mode: 'ehr_writeback',
        explicit_user_consent: true,
        resource_count: 2,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('READ_ONLY_SCOPE_REQUIRED');
    expect(harness.rows).toHaveLength(0);
  });

  it('creates export with 201, deterministic HL7 FHIR R4 Bundle, SHA-256 bundle_digest, HMAC-SHA256 export_hmac, SLA flag, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const expected = buildDeterministicFhirR4Bundle({
      tenantId: TENANT_A,
      targetClinicLabel: 'Stanford Health Care R39',
      resourceCount: 3,
    });
    const expectedBundleDigest = createHash('sha256')
      .update(JSON.stringify(expected.bundle))
      .digest('hex');
    const expectedHmac = createHmac('sha256', TEST_SECRET)
      .update(
        `${TENANT_A}:Stanford Health Care R39:read_only_export:true:${expectedBundleDigest}`
      )
      .digest('hex');

    const res = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f54-create-1')
      .send({
        target_clinic_label: 'Stanford Health Care R39',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 3,
        metadata: { bridge_ref: 'r39' },
      });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.item.tenant_id).toBe(TENANT_A);
    expect(res.body.item.status).toBe('exported');
    expect(res.body.item.fhir_r4_valid).toBe(true);
    expect(res.body.sla_met).toBe(true);
    expect(res.body.bundle.resourceType).toBe('Bundle');
    expect(res.body.bundle.type).toBe('collection');
    expect(res.body.bundle.entry).toHaveLength(3);
    expect(res.body.item.bundle_digest).toBe(expectedBundleDigest);
    expect(res.body.item.export_hmac).toBe(expectedHmac);
    expect(res.body.item.audit_checksum).toHaveLength(64);
    expect(res.body.event.specversion).toBe('1.0');
    expect(res.body.event.type).toBe(
      'com.vitatalent.r14.fhir_r4_export_bridge.v1'
    );
    expect(res.body.event.source).toBe('/api/v2/prod/fhir-r4-export');
  });

  it('replays duplicate requests with the same Idempotency-Key returning 200', async () => {
    const { app, harness } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f54-replay-1')
      .send({
        target_clinic_label: 'Replay Clinic',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 2,
      });
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f54-replay-1')
      .send({
        target_clinic_label: 'Replay Clinic',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 2,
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
      .post('/api/v2/prod/fhir-r4-export')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        target_clinic_label: 'Lock Test Clinic',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 2,
      });
    const id = created.body.item.id as string;

    const getRes = await request(app)
      .get(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);

    const patchOk = await request(app)
      .patch(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'revoked' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.status).toBe('revoked');
    expect(patchOk.body.event.specversion).toBe('1.0');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'exported' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft delete non-resurrection returning 404 on subsequent GET, PATCH, and DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY)
      .send({
        target_clinic_label: 'Deletable Clinic',
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        resource_count: 1,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);
    expect(delOk.body.event.specversion).toBe('1.0');

    const getAfterDel = await request(app)
      .get(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfterDel.status).toBe(404);

    const patchAfterDel = await request(app)
      .patch(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'exported' });
    expect(patchAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/prod/fhir-r4-export/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAgain.status).toBe(404);
  });

  it('streams SSE on GET /stream and enforces degraded mode, 503 circuit breaker, and 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    const sseRes = await request(app)
      .get('/api/v2/prod/fhir-r4-export/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: fhir_r4_export.snapshot');
    expect(sseRes.text).toContain('event: fhir_r4_export.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);
    expect(circuitRes.body.error.code).toBe('CIRCUIT_OPEN');

    const { app: rateLimitApp } = buildTestApp(1);
    const firstAllowed = await request(rateLimitApp)
      .get('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateLimitApp)
      .get('/api/v2/prod/fhir-r4-export')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  });
});
