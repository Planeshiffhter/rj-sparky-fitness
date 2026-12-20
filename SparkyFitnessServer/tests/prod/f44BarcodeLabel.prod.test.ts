import { randomUUID } from 'node:crypto';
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
import {
  F44BarcodeLabelRepository,
  type F44BarcodeLabelScanRow,
} from '../../nutrition/barcode/f44BarcodeLabelRepository.js';
import { createF44BarcodeLabelRouter } from '../../routes/v2/f44BarcodeLabelRoutes.js';

const TEST_SECRET =
  'test-batch7-f44-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111144';
const TENANT_B = '22222222-2222-4222-8222-222222222244';
const WRITE_KEY = 'sk_live_f44_write_key_001';
const VALID_GTIN_13 = '0012345678905';

function createMockDbHarness() {
  const rows: F44BarcodeLabelScanRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f44-a',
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
        sql.includes('FROM public.rj_sparky_fitness_barcode_label_scans_f44') &&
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
          'INSERT INTO public.rj_sparky_fitness_barcode_label_scans_f44'
        )
      ) {
        const now = new Date().toISOString();
        const row: F44BarcodeLabelScanRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          barcode_gtin: String(params[2]),
          source_catalog: String(
            params[3]
          ) as F44BarcodeLabelScanRow['source_catalog'],
          product_name: String(params[4]),
          calories_kcal: Number(params[5]),
          protein_g: Number(params[6]),
          scan_latency_ms: Number(params[7]),
          cache_digest: String(params[8]),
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
        sql.includes('FROM public.rj_sparky_fitness_barcode_label_scans_f44') &&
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
        sql.includes('FROM public.rj_sparky_fitness_barcode_label_scans_f44') &&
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
          'UPDATE public.rj_sparky_fitness_barcode_label_scans_f44'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          barcodeGtin,
          sourceCatalog,
          productName,
          caloriesKcal,
          proteinG,
          scanLatencyMs,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          string | null,
          F44BarcodeLabelScanRow['source_catalog'] | null,
          string | null,
          number | null,
          number | null,
          number | null,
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
        if (barcodeGtin !== null) target.barcode_gtin = barcodeGtin;
        if (sourceCatalog !== null) target.source_catalog = sourceCatalog;
        if (productName !== null) target.product_name = productName;
        if (caloriesKcal !== null) target.calories_kcal = caloriesKcal;
        if (proteinG !== null) target.protein_g = proteinG;
        if (scanLatencyMs !== null) target.scan_latency_ms = scanLatencyMs;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_barcode_label_scans_f44'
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
  const repo = new F44BarcodeLabelRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/barcode-ocr',
    createF44BarcodeLabelRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F44 Zero-Paywall Instant Barcode & Label OCR', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/barcode-ocr/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      feature: 'R14-F44',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.barcode_ocr.v1',
      sla_target: '< 400ms scan-to-log',
    });
  });

  it('rejects unauthenticated requests with 401 and cross-tenant spoofing with 403', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .get('/api/v2/prod/barcode-ocr/scans')
      .set('x-tenant-id', TENANT_B);
    expect(unauth.status).toBe(401);

    const spoofed = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        barcode_gtin: VALID_GTIN_13,
        product_name: 'Greek Yogurt',
        calories_kcal: 150,
        protein_g: 15,
      });
    expect(spoofed.status).toBe(403);
  });

  it('rejects invalid scan payloads with 400 Zod validation errors and invalid GTIN with 400 INVALID_BARCODE', async () => {
    const { app } = buildTestApp();
    const badCatalog = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: VALID_GTIN_13,
        source_catalog: 'paid_vendor_api',
        product_name: 'Greek Yogurt',
        calories_kcal: 150,
        protein_g: 15,
      });
    expect(badCatalog.status).toBe(400);
    expect(badCatalog.body.error.code).toBe('VALIDATION_ERROR');

    const badGtinShort = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: '12345',
        product_name: 'Bad Barcode Product',
        calories_kcal: 100,
        protein_g: 5,
      });
    expect(badGtinShort.status).toBe(400);
    expect(badGtinShort.body.error.code).toBe('INVALID_BARCODE');

    const badGtinAlpha = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: '00123456789AB',
        product_name: 'Alpha Barcode Product',
        calories_kcal: 100,
        protein_g: 5,
      });
    expect(badGtinAlpha.status).toBe(400);
    expect(badGtinAlpha.body.error.code).toBe('INVALID_BARCODE');
  });

  it('creates scan with zero-PII SHA-256 cache_digest, idempotency replay 200, and CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const payload = {
      barcode_gtin: VALID_GTIN_13,
      source_catalog: 'openfoodfacts' as const,
      product_name: 'Organic Rolled Oats',
      calories_kcal: 300,
      protein_g: 10,
      scan_latency_ms: 145,
    };

    const expectedCacheDigest = computeSha256Hex({
      barcodeGtin: payload.barcode_gtin,
      sourceCatalog: payload.source_catalog,
      productName: payload.product_name,
      caloriesKcal: payload.calories_kcal,
      proteinG: payload.protein_g,
    });

    const createRes = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f44-1')
      .send(payload);

    expect(createRes.status).toBe(201);
    expect(createRes.body.item.tenant_id).toBe(TENANT_A);
    expect(createRes.body.item.status).toBe('logged');
    expect(createRes.body.item.cache_digest).toBe(expectedCacheDigest);
    expect(createRes.body.sla_met).toBe(true);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.zero_paywall_instant_barcode_label_ocr.v1'
    );
    expect(createRes.body.event.source).toBe('/api/v2/prod/barcode-ocr');

    const replayRes = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f44-1')
      .send(payload);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(createRes.body.item.id);
  });

  it('derives ocr_fallback status for r34_label_ocr and sla_breach when scan_latency_ms >= 400', async () => {
    const { app } = buildTestApp();

    const ocrRes = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: '01234567',
        source_catalog: 'r34_label_ocr',
        product_name: 'Artisan Sourdough Loaf',
        calories_kcal: 240,
        protein_g: 9,
        scan_latency_ms: 280,
      });
    expect(ocrRes.status).toBe(201);
    expect(ocrRes.body.item.status).toBe('ocr_fallback');
    expect(ocrRes.body.sla_met).toBe(true);

    const breachRes = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: '00012345678905',
        source_catalog: 'r34_label_ocr',
        product_name: 'Slow OCR Protein Bar',
        calories_kcal: 210,
        protein_g: 20,
        scan_latency_ms: 400,
      });
    expect(breachRes.status).toBe(201);
    expect(breachRes.body.item.status).toBe('sla_breach');
    expect(breachRes.body.sla_met).toBe(false);
  });

  it('enforces optimistic locking with 200 on matching version and 409 on stale version', async () => {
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
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        barcode_gtin: VALID_GTIN_13,
        source_catalog: 'usda',
        product_name: 'Almond Butter',
        calories_kcal: 190,
        protein_g: 7,
        scan_latency_ms: 160,
      });
    const id = created.body.item.id as string;

    const patchOk = await request(app)
      .patch(`/api/v2/prod/barcode-ocr/scans/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        calories_kcal: 200,
        protein_g: 8,
        status: 'logged',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.calories_kcal).toBe(200);
    expect(patchOk.body.item.protein_g).toBe(8);
    expect(patchOk.body.item.status).toBe('logged');

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/barcode-ocr/scans/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, status: 'ocr_fallback' });
    expect(patchConflict.status).toBe(409);
    expect(patchConflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces soft-delete non-resurrection returning 404 on subsequent GET and DELETE', async () => {
    const { app } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: VALID_GTIN_13,
        product_name: 'Delete Test Snack',
        calories_kcal: 120,
        protein_g: 4,
      });
    const id = created.body.item.id as string;

    const delOk = await request(app)
      .delete(`/api/v2/prod/barcode-ocr/scans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delOk.status).toBe(200);
    expect(delOk.body).toEqual({ deleted: true, id });

    const afterDelGet = await request(app)
      .get(`/api/v2/prod/barcode-ocr/scans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelGet.status).toBe(404);

    const afterDelDelete = await request(app)
      .delete(`/api/v2/prod/barcode-ocr/scans/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(afterDelDelete.status).toBe(404);
  });

  it('enforces degraded fallback, 503 circuit breaker, SSE /stream, and isolated 429 rate limiting', async () => {
    const { app, harness, resilience } = buildTestApp(10);

    await request(app)
      .post('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY)
      .send({
        barcode_gtin: VALID_GTIN_13,
        product_name: 'SSE Stream Oats',
        calories_kcal: 180,
        protein_g: 6,
        scan_latency_ms: 95,
      });

    const sseRes = await request(app)
      .get('/api/v2/prod/barcode-ocr/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: barcode.scan.sync');
    expect(sseRes.text).toContain('event: barcode.scan.done');

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const rateApp = buildTestApp(1);
    const firstAllowed = await request(rateApp.app)
      .get('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY);
    expect(firstAllowed.status).toBe(200);

    const limitedRes = await request(rateApp.app)
      .get('/api/v2/prod/barcode-ocr/scans')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
