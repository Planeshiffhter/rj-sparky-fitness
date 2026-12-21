import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  EMBED_RENDER_P95_SLA_MS,
  F23EmbeddedAnalyticsRepository,
  type F23ReportScheduleRow,
  type F23ScheduleStatus,
} from '../../analytics/bi/f23EmbeddedAnalyticsRepository.js';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF23EmbeddedAnalyticsRouter } from '../../routes/v2/f23EmbeddedAnalyticsRoutes.js';

const TENANT_A = '00000000-0000-4000-8000-000000002301';
const TENANT_B = '00000000-0000-4000-8000-000000002302';
const SECRET =
  'f23-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f23_readonly_key_001';
const WRITE_KEY = 'sk_live_f23_write_key_002';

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
  const rows: F23ReportScheduleRow[] = [];
  let shouldFail = false;

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      if (shouldFail) {
        throw new Error('simulated database outage');
      }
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
          'INSERT INTO public.rj_sparky_fitness_report_schedules_f23'
        )
      ) {
        const now = new Date().toISOString();
        const row: F23ReportScheduleRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          dashboard_slug: String(params[2]),
          cron_expression: String(params[3]),
          embed_token_jti: String(params[4]),
          embed_token_hash: String(params[5]),
          render_p95_ms: Number(params[6]),
          status: 'active',
          version: 1,
          payload_json: JSON.parse(String(params[7])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[8]),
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
        normalized.includes('WHERE id = $1') &&
        normalized.includes('version = $3')
      ) {
        const match = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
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
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_report_schedules_f23'
        ) &&
        normalized.includes('embed_token_jti = $4')
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        row.embed_token_jti = String(params[3]);
        row.embed_token_hash = String(params[4]);
        row.audit_checksum = String(params[5]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_report_schedules_f23'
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
        if (params[3] !== null) row.dashboard_slug = String(params[3]);
        if (params[4] !== null) row.cron_expression = String(params[4]);
        if (params[5] !== null) row.render_p95_ms = Number(params[5]);
        if (params[6] !== null)
          row.status = String(params[6]) as F23ScheduleStatus;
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
          'UPDATE public.rj_sparky_fitness_report_schedules_f23'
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
  return {
    clientFactory,
    rows,
    setShouldFail(value: boolean) {
      shouldFail = value;
    },
  };
}

function buildTestApp(opts?: {
  maxTokens?: number;
  failureThreshold?: number;
}) {
  const mockPg = createMockPg();
  const resilience = new TenantResilienceController({
    maxTokens: opts?.maxTokens ?? 100,
    refillPerSec: 0,
    failureThreshold: opts?.failureThreshold ?? 2,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  const router = createF23EmbeddedAnalyticsRouter({
    repository: new F23EmbeddedAnalyticsRepository(
      mockPg.clientFactory,
      SECRET
    ),
    resilience,
    authOptions: { signingSecret: SECRET, dbExecutor: createMockAuthDb() },
  });
  app.use('/api/v2/embedded-analytics', router);
  return { app, mockPg, resilience };
}

describe('R14-F23 Embedded Analytics & Executive Dashboards — Production Backend', () => {
  it('enforces 401/403 auth guard and blocks spoofed headers and read-only keys', async () => {
    const { app } = buildTestApp();
    expect(
      (
        await request(app)
          .get('/api/v2/embedded-analytics/schedules')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/embedded-analytics/schedules')
          .set('x-api-key', READONLY_KEY)
          .send({ dashboard_slug: 'exec-kpi' })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/embedded-analytics/schedules')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('rejects invalid create and update payloads with Zod 400', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/embedded-analytics/schedules')
          .set('Authorization', auth)
          .send({ dashboard_slug: '' })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .patch(`/api/v2/embedded-analytics/schedules/${randomUUID()}`)
          .set('Authorization', auth)
          .send({ expected_version: 0, status: 'paused' })
      ).status
    ).toBe(400);
  });

  it('creates schedule (201) with short-lived signed embed token, stores only SHA-256 hash, enforces SLA metadata, and replays idempotently', async () => {
    const { app, mockPg } = buildTestApp();
    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f23-1')
      .send({
        dashboard_slug: 'executive-retention',
        cron_expression: '0 7 * * 1',
        render_p95_ms: 140,
        ttl_sec: 600,
      });

    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.embed_token).toBeTruthy();
    expect(created.body.item.embed_token_hash).toHaveLength(64);
    expect(created.body.item.embed_token_hash).toBe(
      computeSha256Hex(String(created.body.embed_token))
    );
    expect(JSON.stringify(mockPg.rows[0])).not.toContain(
      String(created.body.embed_token)
    );
    expect(created.body.sla).toEqual({
      render_p95_ms: 140,
      target_p95_ms: EMBED_RENDER_P95_SLA_MS,
      within_sla: true,
    });
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f23-1')
      .send({
        dashboard_slug: 'executive-retention',
        cron_expression: '0 7 * * 1',
        render_p95_ms: 140,
      });

    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.embed_token).toBeNull();
    expect(mockPg.rows).toHaveLength(1);
  });

  it('lists and gets tenant-scoped schedules while isolating tenants', async () => {
    const { app } = buildTestApp();
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('Authorization', authA)
      .send({ dashboard_slug: 'tenant-a-exec', render_p95_ms: 280 });
    expect(created.status).toBe(201);
    expect(created.body.sla.within_sla).toBe(false);

    const listA = await request(app)
      .get('/api/v2/embedded-analytics/schedules')
      .set('Authorization', authA);
    expect(listA.status).toBe(200);
    expect(listA.body.count).toBe(1);
    expect(listA.body.sla.all_within_sla).toBe(false);

    const id = String(created.body.item.id);
    expect(
      (
        await request(app)
          .get(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', authA)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', authB)
      ).status
    ).toBe(404);
  });

  it('patches schedule with optimistic locking (200) and rejects stale version (409)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth)
      .send({ dashboard_slug: 'cohort-overview', render_p95_ms: 110 });
    const id = String(created.body.item.id);

    expect(
      (
        await request(app)
          .patch(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 9, status: 'paused' })
      ).status
    ).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/embedded-analytics/schedules/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 1, status: 'paused', render_p95_ms: 95 });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.item.status).toBe('paused');
    expect(updated.body.sla.within_sla).toBe(true);
  });

  it('mints fresh short-lived embed token and updates only jti/hash in DB', async () => {
    const { app, mockPg } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth)
      .send({ dashboard_slug: 'revenue-exec' });
    const id = String(created.body.item.id);
    const oldJti = String(created.body.item.embed_token_jti);

    const minted = await request(app)
      .post(`/api/v2/embedded-analytics/schedules/${id}/mint-token`)
      .set('Authorization', auth)
      .send({ expected_version: 1, ttl_sec: 300 });
    expect(minted.status).toBe(200);
    expect(minted.body.item.version).toBe(2);
    expect(minted.body.item.embed_token_jti).not.toBe(oldJti);
    expect(minted.body.item.embed_token_hash).toBe(
      computeSha256Hex(String(minted.body.embed_token))
    );
    expect(JSON.stringify(mockPg.rows[0])).not.toContain(
      String(minted.body.embed_token)
    );
  });

  it('soft-deletes schedule (200) and prevents resurrection (404)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth)
      .send({ dashboard_slug: 'churn-board' });
    const id = String(created.body.item.id);

    expect(
      (
        await request(app)
          .delete(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v2/embedded-analytics/schedules/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('streams SSE events, exposes /healthz, enforces 429 rate limiting, and trips 503 circuit breaker', async () => {
    const { app, mockPg } = buildTestApp({ maxTokens: 5, failureThreshold: 2 });
    const auth = makeBearer(TENANT_A);

    const health = await request(app).get('/api/v2/embedded-analytics/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F23');
    expect(health.body.render_p95_sla_ms).toBe(EMBED_RENDER_P95_SLA_MS);

    const created = await request(app)
      .post('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth)
      .send({ dashboard_slug: 'live-exec' });
    const id = String(created.body.item.id);

    const sse = await request(app)
      .get(`/api/v2/embedded-analytics/schedules/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: analytics.schedule');

    mockPg.setShouldFail(true);
    const degraded = await request(app)
      .get('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth);
    expect(degraded.status).toBe(200);
    expect(degraded.body.degraded_fallback_used).toBe(true);

    const tripped = await request(app)
      .get('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth);
    expect(tripped.status).toBe(503);

    const circuitOpen = await request(app)
      .get('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth);
    expect(circuitOpen.status).toBe(503);
    expect(circuitOpen.body.error.code).toBe('CIRCUIT_OPEN');

    const rateLimited = await request(app)
      .get('/api/v2/embedded-analytics/schedules')
      .set('Authorization', auth);
    expect(rateLimited.status).toBe(429);
  });
});
