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
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF11TelemetrySloRouter } from '../../routes/v2/f11TelemetrySloRoutes.js';
import {
  F11TelemetrySloRepository,
  type F11TelemetryWindowRow,
} from '../../telemetry/otel/f11TelemetrySloRepository.js';

const TENANT_A = '00000000-0000-4000-8000-000000001101';
const TENANT_B = '00000000-0000-4000-8000-000000001102';
const SECRET =
  'f11-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f11_readonly_key_001';
const WRITE_KEY = 'sk_live_f11_write_key_002';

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

function createMockPg() {
  const rows: F11TelemetryWindowRow[] = [];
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
          'INSERT INTO public.r14_f11_telemetry_slo_windows'
        )
      ) {
        const now = new Date().toISOString();
        const row: F11TelemetryWindowRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          service_name: String(params[2]),
          window_start: String(params[3]),
          window_end: String(params[4]),
          request_count: Number(params[5]),
          error_count: Number(params[6]),
          p95_latency_ms: Number(params[7]),
          sampled_rate: Number(params[8]),
          anomaly_detected: Boolean(params[9]),
          status: String(params[10]),
          version: 1,
          payload_json: JSON.parse(String(params[11])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[12]),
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
        const matched = rows.filter(
          (r) => r.tenant_id === String(params[0]) && r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f11_telemetry_slo_windows') &&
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
        if (params[3] !== null) row.request_count = Number(params[3]);
        if (params[6] !== null) row.status = String(params[6]);
        row.audit_checksum = String(params[7]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f11_telemetry_slo_windows') &&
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

function buildTestApp(maxTokens = 100) {
  const mockPg = createMockPg();
  const app = express();
  app.use(express.json());
  const router = createF11TelemetrySloRouter({
    repository: new F11TelemetrySloRepository(mockPg.clientFactory),
    resilience: new TenantResilienceController({ maxTokens, refillPerSec: 0 }),
    authOptions: { signingSecret: SECRET, dbExecutor: createMockAuthDb() },
  });
  app.use('/api/v2/telemetry-slo', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r07-telemetry-error-usage-metering-hook',
    router
  );
  return { app, mockPg };
}

describe('R14-F11 Telemetry, Error & Usage Metering Hook — Production Backend', () => {
  it('rejects unauthenticated, spoofable, read-only, and cross-tenant requests', async () => {
    const { app } = buildTestApp();
    expect(
      (
        await request(app)
          .get('/api/v2/telemetry-slo/windows')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/telemetry-slo/windows')
          .set('x-api-key', READONLY_KEY)
          .send({
            service_name: 'api-gw',
            window_start: '2026-12-19T00:00:00Z',
            window_end: '2026-12-19T00:05:00Z',
          })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/telemetry-slo/windows')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('validates Zod (400), preserves 100% anomaly sampling, dedups, locks (409), streams SSE, and soft-deletes', async () => {
    const { app, mockPg } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/telemetry-slo/windows')
          .set('Authorization', auth)
          .send({})
      ).status
    ).toBe(400);

    const created = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/r07-telemetry-error-usage-metering-hook/windows'
      )
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f11-1')
      .send({
        service_name: 'sparky-api',
        window_start: '2026-12-19T00:00:00Z',
        window_end: '2026-12-19T00:05:00Z',
        request_count: 500,
        error_count: 3,
        p95_latency_ms: 620,
      });
    expect(created.status).toBe(201);
    expect(created.body.item.anomaly_detected).toBe(true);
    expect(created.body.item.sampled_rate).toBe(1.0);
    expect(created.headers['cache-control']).toBe('no-store');

    const replay = await request(app)
      .post('/api/v2/telemetry-slo/windows')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f11-1')
      .send({
        service_name: 'sparky-api',
        window_start: '2026-12-19T00:00:00Z',
        window_end: '2026-12-19T00:05:00Z',
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(mockPg.rows).toHaveLength(1);

    const id = String(created.body.item.id);
    expect(
      (
        await request(app)
          .patch(`/api/v2/telemetry-slo/windows/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 9, status: 'closed' })
      ).status
    ).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/telemetry-slo/windows/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 1, status: 'closed' });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);

    const sse = await request(app)
      .get(`/api/v2/telemetry-slo/windows/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: telemetry.window');

    expect(
      (
        await request(app)
          .delete(`/api/v2/telemetry-slo/windows/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v2/telemetry-slo/windows/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('enforces 429 rate limiting and exposes /healthz', async () => {
    const { app } = buildTestApp(1);
    const health = await request(app).get('/api/v2/telemetry-slo/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F11');

    const auth = makeBearer(TENANT_A);
    expect(
      (
        await request(app)
          .get('/api/v2/telemetry-slo/windows')
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v2/telemetry-slo/windows')
          .set('Authorization', auth)
      ).status
    ).toBe(429);
  });
});
