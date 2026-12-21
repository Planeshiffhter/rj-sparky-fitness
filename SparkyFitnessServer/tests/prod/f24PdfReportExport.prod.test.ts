import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  F24PdfReportExportRepository,
  type F24PdfReportExportRow,
  PDF_A_RENDER_SLA_P95_MS,
  computeArtifactSha256,
} from '../../export/pdf/f24PdfReportExportRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF24PdfReportExportRouter } from '../../routes/v2/f24PdfReportExportRoutes.js';

const TENANT_A = '00000000-0000-4000-8000-000000002401';
const TENANT_B = '00000000-0000-4000-8000-000000002402';
const SECRET =
  'f24-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f24_readonly_key_001';
const WRITE_KEY = 'sk_live_f24_write_key_002';

function makeBearer(tenantId: string): string {
  return `Bearer ${signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    SECRET
  )}`;
}

function createMockAuthDb(): AuthDbExecutor {
  const rowsByHash = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_KEY),
      {
        id: 'k-ro',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'k-rw',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);
  return {
    async query(_sql: string, params: unknown[] = []) {
      const found = rowsByHash.get(String(params[0] ?? ''));
      return { rows: found ? [found] : [] };
    },
  };
}

function createMockPg(options?: { failList?: boolean }) {
  const rows: F24PdfReportExportRow[] = [];
  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const match = rows.find(
          (r) =>
            r.tenant_id === String(params[0]) &&
            r.idempotency_key === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith(
          'INSERT INTO public.rj_sparky_fitness_document_export_jobs_f24'
        )
      ) {
        const now = new Date().toISOString();
        const row: F24PdfReportExportRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          template_id: String(params[2]),
          pdfa_profile: String(params[3]),
          artifact_sha256: String(params[4]),
          render_p95_ms: Number(params[5]),
          status: 'queued',
          version: 1,
          payload_json: JSON.parse(String(params[6])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[7]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE id = $1')
      ) {
        const match = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1')
      ) {
        if (options?.failList) {
          throw new Error('simulated postgres failure');
        }
        const matched = rows.filter(
          (r) => r.tenant_id === String(params[0]) && r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_document_export_jobs_f24'
        ) &&
        normalized.includes('version = $3')
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        if (params[3] !== null) row.template_id = String(params[3]);
        if (params[4] !== null) row.pdfa_profile = String(params[4]);
        if (params[5] !== null) row.render_p95_ms = Number(params[5]);
        if (params[6] !== null) row.status = String(params[6]);
        if (params[7] !== null) {
          row.payload_json = JSON.parse(String(params[7])) as Record<
            string,
            unknown
          >;
        }
        row.audit_checksum = String(params[8]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_document_export_jobs_f24'
        ) &&
        normalized.includes("status = 'deleted'")
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        row.deleted_at = new Date().toISOString();
        row.status = 'deleted';
        return { rows: [{ id: row.id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {
      // no-op
    },
  };
  const clientFactory: DbClientFactory = async () => client;
  return { clientFactory, rows };
}

function buildTestApp(opts?: {
  maxTokens?: number;
  failureThreshold?: number;
  failList?: boolean;
}) {
  const mockPg = createMockPg({ failList: opts?.failList });
  const resilience = new TenantResilienceController({
    maxTokens: opts?.maxTokens ?? 100,
    refillPerSec: 0,
    failureThreshold: opts?.failureThreshold ?? 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  const router = createF24PdfReportExportRouter({
    repository: new F24PdfReportExportRepository(mockPg.clientFactory),
    resilience,
    authOptions: { signingSecret: SECRET, dbExecutor: createMockAuthDb() },
  });
  app.use('/api/v2/pdf-exports', router);
  return { app, mockPg, resilience };
}

describe('R14-F24 Deterministic PDF & Branded Report Export — Production Backend', () => {
  it('enforces 401/403 auth guard and blocks spoofable headers and read-only keys', async () => {
    const { app } = buildTestApp();

    expect(
      (
        await request(app)
          .get('/api/v2/pdf-exports/jobs')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/pdf-exports/jobs')
          .set('x-api-key', READONLY_KEY)
          .send({ template_id: 'branded-weekly-v1' })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/pdf-exports/jobs')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('returns 400 on invalid Zod payloads for POST and PATCH', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/pdf-exports/jobs')
          .set('Authorization', auth)
          .send({ template_id: '', pdfa_profile: 'PDF/X-9' })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .patch(`/api/v2/pdf-exports/jobs/${randomUUID()}`)
          .set('Authorization', auth)
          .send({ expected_version: 0, status: 'completed' })
      ).status
    ).toBe(400);
  });

  it('creates export job (201) with deterministic artifact_sha256 and replays idempotently (200)', async () => {
    const { app, mockPg } = buildTestApp();

    const payloadA = {
      z_section: 'summary',
      a_metrics: { kcal: 2150, bmi: 22 },
    };
    const payloadB = {
      a_metrics: { bmi: 22, kcal: 2150 },
      z_section: 'summary',
    };

    const expectedSha = computeArtifactSha256(
      'branded-monthly-v1',
      'PDF/A-2b',
      payloadA
    );
    expect(
      computeArtifactSha256('branded-monthly-v1', 'PDF/A-2b', payloadB)
    ).toBe(expectedSha);

    const created = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f24-1')
      .send({
        template_id: 'branded-monthly-v1',
        pdfa_profile: 'PDF/A-2b',
        render_p95_ms: 420,
        payload_json: payloadA,
      });

    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.item.artifact_sha256).toBe(expectedSha);
    expect(created.body.item.audit_checksum).toHaveLength(64);
    expect(created.body.sla).toEqual({
      target_p95_ms: PDF_A_RENDER_SLA_P95_MS,
      observed_p95_ms: 420,
      compliant: true,
    });
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.idempotent_replay).toBe(false);

    const replay = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f24-1')
      .send({
        template_id: 'branded-monthly-v1',
        pdfa_profile: 'PDF/A-2b',
        render_p95_ms: 420,
        payload_json: payloadB,
      });

    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.artifact_sha256).toBe(expectedSha);
    expect(mockPg.rows).toHaveLength(1);
  });

  it('lists and gets export jobs (200) with SLA breach detection when >= 900ms', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth)
      .send({
        template_id: 'branded-executive-v2',
        pdfa_profile: 'PDF/A-3b',
        render_p95_ms: 950,
        payload_json: { title: 'Q4 Summary' },
      });
    expect(created.status).toBe(201);
    const id = String(created.body.item.id);

    const listRes = await request(app)
      .get('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(listRes.body.sla_target_p95_ms).toBe(900);

    const getRes = await request(app)
      .get(`/api/v2/pdf-exports/jobs/${id}`)
      .set('Authorization', auth);
    expect(getRes.status).toBe(200);
    expect(getRes.body.item.id).toBe(id);
    expect(getRes.body.sla.compliant).toBe(false);
  });

  it('updates with optimistic locking (200) and rejects stale version (409)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth)
      .send({
        template_id: 'branded-weekly-v1',
        render_p95_ms: 310,
      });
    const id = String(created.body.item.id);

    expect(
      (
        await request(app)
          .patch(`/api/v2/pdf-exports/jobs/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 9, status: 'rendering' })
      ).status
    ).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/pdf-exports/jobs/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 1, status: 'completed', render_p95_ms: 480 });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.item.status).toBe('completed');
    expect(updated.body.sla.compliant).toBe(true);
    expect(updated.body.event.specversion).toBe('1.0');
  });

  it('soft-deletes export job (200) and prevents resurrection (404)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth)
      .send({ template_id: 'branded-annual-v1' });
    const id = String(created.body.item.id);

    expect(
      (
        await request(app)
          .delete(`/api/v2/pdf-exports/jobs/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .get(`/api/v2/pdf-exports/jobs/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .patch(`/api/v2/pdf-exports/jobs/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 1, status: 'rendering' })
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .delete(`/api/v2/pdf-exports/jobs/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('streams SSE events on GET /jobs/:id/stream', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth)
      .send({
        template_id: 'branded-stream-v1',
        render_p95_ms: 250,
      });
    const id = String(created.body.item.id);

    const sse = await request(app)
      .get(`/api/v2/pdf-exports/jobs/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    expect(sse.text).toContain('event: pdf.job');
    expect(sse.text).toContain('event: pdf.sla');
    expect(sse.text).toContain('event: pdf.done');
  });

  it('enforces 429 rate limiting, 503 circuit breaker, degraded fallback, and exposes /healthz', async () => {
    const healthApp = buildTestApp({ maxTokens: 1 }).app;
    const health = await request(healthApp).get('/api/v2/pdf-exports/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F24');
    expect(health.body.sla_p95_ms_target).toBe(900);

    const auth = makeBearer(TENANT_A);
    expect(
      (
        await request(healthApp)
          .get('/api/v2/pdf-exports/jobs')
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(healthApp)
          .get('/api/v2/pdf-exports/jobs')
          .set('Authorization', auth)
      ).status
    ).toBe(429);

    const { app: cbApp } = buildTestApp({
      maxTokens: 10,
      failureThreshold: 1,
      failList: true,
    });
    const degraded = await request(cbApp)
      .get('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth);
    expect(degraded.status).toBe(200);
    expect(degraded.body.degraded_fallback_used).toBe(true);
    expect(degraded.body.status).toBe('degraded');

    const circuitOpen = await request(cbApp)
      .get('/api/v2/pdf-exports/jobs')
      .set('Authorization', auth);
    expect(circuitOpen.status).toBe(503);
    expect(circuitOpen.body.error.code).toBe('CIRCUIT_OPEN');
  });
});
