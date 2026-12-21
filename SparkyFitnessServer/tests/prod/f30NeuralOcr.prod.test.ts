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
  F30NeuralOcrRepository,
  type F30OcrExtractionJobRow,
  type OcrEngine,
  type OcrJobStatus,
} from '../../ingest/ocr/f30NeuralOcrRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF30NeuralOcrRouter } from '../../routes/v2/f30NeuralOcrRoutes.js';

const TEST_SECRET =
  'test-batch6-f30-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111130';
const TENANT_B = '22222222-2222-4222-8222-222222222230';
const WRITE_KEY = 'sk_live_f30_write_key_001';

function createMockDbHarness() {
  const rows: F30OcrExtractionJobRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f30-a',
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
        sql.includes('FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30') &&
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
          'INSERT INTO public.rj_sparky_fitness_ocr_extraction_jobs_f30'
        )
      ) {
        const now = new Date().toISOString();
        const row: F30OcrExtractionJobRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          ocr_engine: String(params[2]) as OcrEngine,
          source_sha256: String(params[3]),
          confidence_score: Number(params[4]),
          page_count: Number(params[5]),
          ms_per_page: Number(params[6]),
          status: String(params[7]) as OcrJobStatus,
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
        sql.includes('FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30') &&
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
        sql.includes('FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30') &&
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
          'UPDATE public.rj_sparky_fitness_ocr_extraction_jobs_f30'
        ) &&
        sql.includes('version = $3')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          ocrEngine,
          confidenceScore,
          msPerPage,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          OcrEngine | null,
          number | null,
          number | null,
          OcrJobStatus | null,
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
        if (ocrEngine !== null) target.ocr_engine = ocrEngine;
        if (confidenceScore !== null) target.confidence_score = confidenceScore;
        if (msPerPage !== null) target.ms_per_page = msPerPage;
        if (status !== null) target.status = status;
        target.audit_checksum = checksum;
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target as unknown as Record<string, unknown>] };
      }
      if (
        sql.includes(
          'UPDATE public.rj_sparky_fitness_ocr_extraction_jobs_f30'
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
  const repo = new F30NeuralOcrRepository(harness.clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens,
    failureThreshold: 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/neural-ocr',
    createF30NeuralOcrRouter({
      repository: repo,
      resilience,
      authOptions: { dbExecutor: harness.authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, harness, resilience };
}

describe('R14-F30 Neural OCR & Attachment Ingestion', () => {
  it('returns 200 on healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/prod/neural-ocr/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.feature).toBe('R14-F30');
    expect(res.body.schema).toBe('ingest.ocr.v1');
  });

  it('rejects unauthenticated requests with 401 even when spoofed headers are sent', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v2/prod/neural-ocr/jobs')
      .set('x-tenant-id', TENANT_B)
      .set('x-actor-roles', 'admin');
    expect(res.status).toBe(401);
  });

  it('rejects spoofed x-tenant-id header with 403', async () => {
    const { app } = buildTestApp();
    const spoofRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .set('x-tenant-id', TENANT_B)
      .send({
        source_ref: 's3://bucket/lab-panel.pdf',
        confidence_score: 94,
        page_count: 3,
        ms_per_page: 120,
      });
    expect(spoofRes.status).toBe(403);
  });

  it('rejects invalid payloads with 400 Zod validation error', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .send({ source_ref: '', confidence_score: 150, page_count: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('routes OCR engines by confidence score, checks <180ms/page SLA, and replays idempotently', async () => {
    const { app } = buildTestApp();

    const tesseractRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f30-tess')
      .send({
        source_ref: 's3://attachments/scan-high.pdf',
        confidence_score: 93,
        page_count: 2,
        ms_per_page: 140,
        metadata: { filename: 'scan-high.pdf' },
      });

    expect(tesseractRes.status).toBe(201);
    expect(tesseractRes.body.item.tenant_id).toBe(TENANT_A);
    expect(tesseractRes.body.item.ocr_engine).toBe('tesseract');
    expect(tesseractRes.body.item.status).toBe('completed');
    expect(tesseractRes.body.item.source_sha256).toHaveLength(64);
    expect(tesseractRes.body.item.audit_checksum).toHaveLength(64);
    expect(tesseractRes.body.sla_met).toBe(true);
    expect(tesseractRes.body.event.specversion).toBe('1.0');

    const replayRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f30-tess')
      .send({
        source_ref: 's3://attachments/scan-high.pdf',
        confidence_score: 93,
        page_count: 2,
        ms_per_page: 140,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.item.id).toBe(tesseractRes.body.item.id);

    const suryaRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .send({
        source_ref: 's3://attachments/scan-surya.pdf',
        confidence_score: 80,
        page_count: 1,
        ms_per_page: 175,
      });
    expect(suryaRes.status).toBe(201);
    expect(suryaRes.body.item.ocr_engine).toBe('surya');
    expect(suryaRes.body.item.status).toBe('completed');
    expect(suryaRes.body.sla_met).toBe(true);

    const paddleRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .send({
        source_ref: 's3://attachments/scan-paddle.pdf',
        confidence_score: 65,
        page_count: 4,
        ms_per_page: 180,
      });
    expect(paddleRes.status).toBe(201);
    expect(paddleRes.body.item.ocr_engine).toBe('paddle');
    expect(paddleRes.body.item.status).toBe('completed');
    expect(paddleRes.body.sla_met).toBe(false);

    const escalatedRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .send({
        source_ref: 's3://attachments/scan-handwritten.pdf',
        confidence_score: 45,
        page_count: 2,
        ms_per_page: 320,
      });
    expect(escalatedRes.status).toBe(201);
    expect(escalatedRes.body.item.ocr_engine).toBe('minicpm-v');
    expect(escalatedRes.body.item.status).toBe('escalated');
    expect(escalatedRes.body.sla_met).toBe(false);
  });

  it('lists and retrieves OCR jobs scoped to authenticated tenant', async () => {
    const { app } = buildTestApp();
    const createRes = await request(app)
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY)
      .send({
        source_ref: 's3://attachments/receipt.png',
        confidence_score: 96,
        page_count: 1,
        ms_per_page: 95,
      });
    const id = createRes.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.items[0].id).toBe(id);

    const getRes = await request(app)
      .get(`/api/v2/prod/neural-ocr/jobs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);
    expect(getRes.body.sla_met).toBe(true);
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
      .post('/api/v2/prod/neural-ocr/jobs')
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        source_ref: 's3://attachments/bloodwork.pdf',
        confidence_score: 70,
        page_count: 3,
        ms_per_page: 210,
      });
    const id = created.body.item.id as string;
    expect(created.body.item.ocr_engine).toBe('paddle');

    const sseRes = await request(app)
      .get(`/api/v2/prod/neural-ocr/jobs/${id}/stream`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: ocr.job');
    expect(sseRes.text).toContain('event: ocr.done');

    const patchOk = await request(app)
      .patch(`/api/v2/prod/neural-ocr/jobs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        expected_version: 1,
        confidence_score: 95,
        ms_per_page: 110,
        status: 'completed',
      });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.item.version).toBe(2);
    expect(patchOk.body.item.ocr_engine).toBe('tesseract');
    expect(patchOk.body.sla_met).toBe(true);

    const patchConflict = await request(app)
      .patch(`/api/v2/prod/neural-ocr/jobs/${id}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ expected_version: 1, ms_per_page: 90 });
    expect(patchConflict.status).toBe(409);

    const delOk = await request(app)
      .delete(`/api/v2/prod/neural-ocr/jobs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(delOk.status).toBe(200);
    expect(delOk.body.deleted).toBe(true);

    const afterDel = await request(app)
      .get(`/api/v2/prod/neural-ocr/jobs/${id}`)
      .set('Authorization', `Bearer ${bearer}`);
    expect(afterDel.status).toBe(404);
  });

  it('enforces 429 rate limiting, degraded fallback, and 503 circuit breaker', async () => {
    const { app, harness, resilience } = buildTestApp(2);

    harness.triggerNextFailure();
    const degradedRes = await request(app)
      .get('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    for (let i = 0; i < 5; i += 1) {
      resilience.recordFailure(TENANT_A);
    }
    const circuitRes = await request(app)
      .get('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY);
    expect(circuitRes.status).toBe(503);

    const limitedRes = await request(app)
      .get('/api/v2/prod/neural-ocr/jobs')
      .set('x-api-key', WRITE_KEY);
    expect(limitedRes.status).toBe(429);
  });
});
