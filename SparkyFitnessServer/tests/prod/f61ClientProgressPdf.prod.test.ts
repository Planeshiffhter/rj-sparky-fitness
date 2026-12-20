import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type F61ClientProgressPackRow,
  F61ClientProgressPdfRepository,
} from '../../coaching/reports/f61ClientProgressPdfRepository.js';
import {
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF61ClientProgressPdfRouter } from '../../routes/v2/f61ClientProgressPdfRoutes.js';

const TEST_SECRET =
  'test-batch13-f61-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111161';
const WRITE_KEY = 'sk_live_f61_write_key_001';

function createMockDbHarness() {
  const rows: F61ClientProgressPackRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f61-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['coach'] }),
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
        return { rows: [{ id: uid, role: 'coach', is_active: true }] };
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
        const row: F61ClientProgressPackRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          client_label: String(params[2]),
          template_id: String(params[3]),
          coach_weekly_use_pct: Number(params[4]),
          white_label_brand: String(params[5]),
          r38_narrative_enabled: Boolean(params[6]),
          coach_token_scoped: Boolean(params[7]),
          pdf_pack_digest: String(params[8]),
          pack_hmac: String(params[9]),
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
          'UPDATE public.rj_sparky_fitness_client_progress_packs_f61'
        )
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          coachWeeklyUsePct,
          whiteLabelBrand,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          string | null,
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
        if (coachWeeklyUsePct !== null) {
          found.coach_weekly_use_pct = coachWeeklyUsePct;
        }
        if (whiteLabelBrand !== null) found.white_label_brand = whiteLabelBrand;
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
    '/api/v2/prod/client-progress-pdf-packs',
    createF61ClientProgressPdfRouter({
      repository: new F61ClientProgressPdfRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F61 Automated Branded Client Progress PDF Packs (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/client-progress-pdf-packs/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F61');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/client-progress-pdf-packs'
    );
    expect(unauth.status).toBe(401);
  });

  it('rejects unscoped coach tokens (403 COACH_SCOPED_TOKEN_REQUIRED)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY)
      .send({
        client_label: 'Alex Rivera',
        coach_token_scoped: false,
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('COACH_SCOPED_TOKEN_REQUIRED');
  });

  it('creates PDF pack with HMAC-SHA256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      client_label: 'Jordan Lee',
      template_id: 'r01_deterministic_v1',
      coach_weekly_use_pct: 94,
      white_label_brand: 'peak_pt_studio',
      r38_narrative_enabled: true,
      coach_token_scoped: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f61-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.pdf_pack_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.pack_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f61-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when coach_weekly_use_pct is below 90', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY)
      .send({
        client_label: 'Casey Morgan',
        coach_weekly_use_pct: 75,
        coach_token_scoped: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY)
      .send({
        client_label: 'Sam Patel',
        coach_weekly_use_pct: 91,
        coach_token_scoped: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/client-progress-pdf-packs/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, white_label_brand: 'elite_pt' });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/client-progress-pdf-packs/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, white_label_brand: 'stale_pt' });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/client-progress-pdf-packs/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/client-progress-pdf-packs/${id}`)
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
      .get('/api/v2/prod/client-progress-pdf-packs/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: client_progress_pdf_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/client-progress-pdf-packs')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
