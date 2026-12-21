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
} from '../../middleware/prodAuthGuard.js';
import { createF78ErgonomicMicrobreakRouter } from '../../routes/v2/f78ErgonomicMicrobreakRoutes.js';
import {
  F78ErgonomicMicrobreakRepository,
  type F78ErgonomicMicrobreakRow,
} from '../../wellness/ergonomics/f78ErgonomicMicrobreakRepository.js';

const TEST_SECRET =
  'test-batch16-f78-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111178';
const WRITE_KEY = 'sk_live_f78_write_key_001';

function createMockDbHarness() {
  const rows: F78ErgonomicMicrobreakRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f78-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['admin'] }),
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
        return { rows: [{ id: uid, role: 'admin', is_active: true }] };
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
        const row: F78ErgonomicMicrobreakRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          drill_name: String(params[2]),
          local_only_idle_detection: Boolean(params[3]),
          calendar_quiet_hours_respected: Boolean(params[4]),
          weekly_b2b_dau_pct: Number(params[5]),
          break_duration_seconds: Number(params[6]),
          drill_digest: String(params[7]),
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
          'UPDATE public.rj_sparky_fitness_ergonomic_microbreaks_f78'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          weeklyB2bDauPct,
          breakDurationSeconds,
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
        if (weeklyB2bDauPct !== null)
          found.weekly_b2b_dau_pct = weeklyB2bDauPct;
        if (breakDurationSeconds !== null)
          found.break_duration_seconds = breakDurationSeconds;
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
    '/api/v2/prod/ergonomic-microbreaks',
    createF78ErgonomicMicrobreakRouter({
      repository: new F78ErgonomicMicrobreakRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F78 Adaptive Ergonomic & Desk-Worker Micro-Breaks (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/ergonomic-microbreaks/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F78');
    expect(health.body.status).toBe('ok');
    expect(health.body.degraded).toBe(false);
    expect(health.body.schema).toBe('wellness.ergonomic_microbreaks.v1');
    expect(health.body.sla_target).toBe('>= 65% weekly B2B DAU');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/ergonomic-microbreaks');
    expect(unauth.status).toBe(401);
  });

  it('rejects requests without local-only idle detection (400 LOCAL_IDLE_DETECTION_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .send({
        drill_name: 'Neck & Shoulder Reset',
        local_only_idle_detection: false,
        calendar_quiet_hours_respected: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('LOCAL_IDLE_DETECTION_REQUIRED');
  });

  it('rejects requests violating calendar quiet hours (400 QUIET_HOURS_VIOLATION)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .send({
        drill_name: '20-20-20 Eye Relief',
        local_only_idle_detection: true,
        calendar_quiet_hours_respected: false,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('QUIET_HOURS_VIOLATION');
  });

  it('creates micro-break with SHA-256 digest and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      drill_name: 'Thoracic Mobility Flow',
      local_only_idle_detection: true,
      calendar_quiet_hours_respected: true,
      weekly_b2b_dau_pct: 74,
      break_duration_seconds: 180,
    };

    const created = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f78-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.status).toBe('scheduled');
    expect(created.body.item.drill_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.audit_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.ergonomic_microbreaks.v1'
    );

    const replay = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f78-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when weekly_b2b_dau_pct is below 65', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .send({
        drill_name: 'Wrist Flexor Stretch',
        local_only_idle_detection: true,
        calendar_quiet_hours_respected: true,
        weekly_b2b_dau_pct: 52,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY)
      .send({
        drill_name: 'Seated Hip Opener',
        local_only_idle_detection: true,
        calendar_quiet_hours_respected: true,
        weekly_b2b_dau_pct: 70,
        break_duration_seconds: 120,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/ergonomic-microbreaks/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({
        expected_version: 1,
        status: 'snoozed',
        break_duration_seconds: 90,
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.item.status).toBe('snoozed');

    const conflict = await request(app)
      .patch(`/api/v2/prod/ergonomic-microbreaks/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, weekly_b2b_dau_pct: 80 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/ergonomic-microbreaks/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/ergonomic-microbreaks/${id}`)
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
      .get('/api/v2/prod/ergonomic-microbreaks/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: ergonomic_microbreak_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/ergonomic-microbreaks')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
