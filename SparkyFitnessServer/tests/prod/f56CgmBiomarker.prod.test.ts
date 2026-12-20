import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F56CgmBiomarkerOverlayRow,
  F56CgmBiomarkerRepository,
} from '../../biomarkers/cgm/f56CgmBiomarkerRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF56CgmBiomarkerRouter } from '../../routes/v2/f56CgmBiomarkerRoutes.js';

const TEST_SECRET =
  'test-batch12-f56-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111156';
const WRITE_KEY = 'sk_live_f56_write_key_001';

function createMockDbHarness() {
  const rows: F56CgmBiomarkerOverlayRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f56-a',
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
        const row: F56CgmBiomarkerOverlayRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          sensor_source: String(params[2]),
          avg_glucose_mg_dl: Number(params[3]),
          time_in_range_pct: Number(params[4]),
          lab_upload_conv_pct: Number(params[5]),
          e2ee_cipher_algo: String(params[6]),
          wellness_disclaimer: String(params[7]),
          biomarker_digest: String(params[8]),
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
          'UPDATE public.rj_sparky_fitness_cgm_biomarker_overlays_f56'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          timeInRangePct,
          labUploadConvPct,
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
        if (timeInRangePct !== null) found.time_in_range_pct = timeInRangePct;
        if (labUploadConvPct !== null) {
          found.lab_upload_conv_pct = labUploadConvPct;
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
    '/api/v2/prod/cgm-biomarker-overlay',
    createF56CgmBiomarkerRouter({
      repository: new F56CgmBiomarkerRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F56 CGM & Blood Biomarker Wellness Overlay (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/cgm-biomarker-overlay/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F56');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/cgm-biomarker-overlay');
    expect(unauth.status).toBe(401);
  });

  it('blocks medical diagnoses (400 MEDICAL_ADVICE_BLOCKED) and enforces R08 E2EE (400 E2EE_REQUIRED)', async () => {
    const app = buildApp();
    const medBlocked = await request(app)
      .post('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY)
      .send({
        sensor_source: 'dexcom',
        avg_glucose_mg_dl: 102,
        time_in_range_pct: 91,
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'Y2dtLWNpcGhlcnRleHQ=',
        iv_b64: 'MTIzNDU2Nzg5MDEy',
        contains_medical_diagnosis: true,
      });
    expect(medBlocked.status).toBe(400);
    expect(medBlocked.body.error.code).toBe('MEDICAL_ADVICE_BLOCKED');

    const noE2ee = await request(app)
      .post('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY)
      .send({
        sensor_source: 'libre',
        avg_glucose_mg_dl: 98,
        time_in_range_pct: 94,
        e2ee_cipher_algo: 'PLAINTEXT',
        ciphertext_b64: '',
        iv_b64: '',
      });
    expect(noE2ee.status).toBe(400);
    expect(noE2ee.body.error.code).toBe('E2EE_REQUIRED');
  });

  it('creates E2EE CGM overlay with SHA-256 biomarker_digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      sensor_source: 'dexcom',
      avg_glucose_mg_dl: 96.4,
      time_in_range_pct: 93.5,
      lab_upload_conv_pct: 52,
      e2ee_cipher_algo: 'AES-256-GCM',
      ciphertext_b64: 'ZW5jcnlwdGVkLWNnbS1sYWI=',
      iv_b64: 'MTIzNDU2Nzg5MDEy',
    };

    const created = await request(app)
      .post('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f56-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.wellness_disclaimer).toBe(
      'non_medical_wellness_only'
    );
    expect(created.body.item.biomarker_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f56-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY)
      .send({
        sensor_source: 'r34_lab_pdf',
        avg_glucose_mg_dl: 99,
        time_in_range_pct: 90,
        lab_upload_conv_pct: 49,
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'bGFiLXBkZi1jaXBoZXI=',
        iv_b64: 'MTIzNDU2Nzg5MDEy',
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/cgm-biomarker-overlay/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, time_in_range_pct: 95 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/cgm-biomarker-overlay/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, time_in_range_pct: 92 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/cgm-biomarker-overlay/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/cgm-biomarker-overlay/${id}`)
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
      .get('/api/v2/prod/cgm-biomarker-overlay/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: cgm_biomarker_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/cgm-biomarker-overlay')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
