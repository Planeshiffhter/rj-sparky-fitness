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
  type F66FitWrappedReelRow,
  F66FitWrappedReelRepository,
} from '../../media/wrapped/f66FitWrappedReelRepository.js';
import {
  type AuthDbExecutor,
  sha256Hex,
} from '../../middleware/prodAuthGuard.js';
import { createF66FitWrappedReelRouter } from '../../routes/v2/f66FitWrappedReelRoutes.js';

const TEST_SECRET =
  'test-batch14-f66-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111166';
const WRITE_KEY = 'sk_live_f66_write_key_001';

function createMockDbHarness() {
  const rows: F66FitWrappedReelRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f66-a',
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
        const row: F66FitWrappedReelRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          recap_month: String(params[2]),
          aspect_ratio: String(params[3]),
          social_share_rate_pct: Number(params[4]),
          opt_in_anonymized_share: Boolean(params[5]),
          spot_k8s_batched: Boolean(params[6]),
          r38_highlight_script_enabled: Boolean(params[7]),
          reel_digest: String(params[8]),
          share_hmac: String(params[9]),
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
        sql.includes('UPDATE public.rj_sparky_fitness_fit_wrapped_reels_f66')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          socialShareRatePct,
          spotK8sBatched,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          number | null,
          boolean | null,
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
        if (socialShareRatePct !== null) {
          found.social_share_rate_pct = socialShareRatePct;
        }
        if (spotK8sBatched !== null) found.spot_k8s_batched = spotK8sBatched;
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
    '/api/v2/prod/fit-wrapped-reels',
    createF66FitWrappedReelRouter({
      repository: new F66FitWrappedReelRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return app;
}

describe('R14-F66 R09 Automated Monthly Fit Wrapped Reels (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const app = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/fit-wrapped-reels/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F66');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get('/api/v2/prod/fit-wrapped-reels');
    expect(unauth.status).toBe(401);
  });

  it('rejects non-opt-in share (403) and non-9:16 aspect ratio (400)', async () => {
    const app = buildApp();
    const noConsent = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .send({
        recap_month: '2026-12',
        opt_in_anonymized_share: false,
      });
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.error.code).toBe('OPT_IN_ANONYMIZED_SHARE_REQUIRED');

    const badAspect = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .send({
        recap_month: '2026-12',
        aspect_ratio: '16:9',
        opt_in_anonymized_share: true,
      });
    expect(badAspect.status).toBe(400);
    expect(badAspect.body.error.code).toBe('INVALID_ASPECT_RATIO');
  });

  it('creates 9:16 Fit Wrapped reel with HMAC-SHA256 and replays idempotently', async () => {
    const app = buildApp();
    const payload = {
      recap_month: '2026-12',
      aspect_ratio: '9:16',
      social_share_rate_pct: 22,
      opt_in_anonymized_share: true,
      spot_k8s_batched: true,
      r38_highlight_script_enabled: true,
    };

    const created = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f66-idem-1')
      .send(payload);
    expect(created.status).toBe(201);
    expect(created.body.sla_met).toBe(true);
    expect(created.body.item.reel_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.item.share_hmac).toMatch(/^[a-f0-9]{64}$/);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f66-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
  });

  it('marks sla_breach when social_share_rate_pct is below 18', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .send({
        recap_month: '2026-11',
        social_share_rate_pct: 12,
        opt_in_anonymized_share: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.sla_met).toBe(false);
    expect(res.body.item.status).toBe('sla_breach');
  });

  it('enforces optimistic locking (409) and non-resurrection after soft delete (404)', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY)
      .send({
        recap_month: '2026-10',
        social_share_rate_pct: 20,
        opt_in_anonymized_share: true,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/fit-wrapped-reels/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, social_share_rate_pct: 25 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);

    const conflict = await request(app)
      .patch(`/api/v2/prod/fit-wrapped-reels/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, social_share_rate_pct: 19 });
    expect(conflict.status).toBe(409);

    const del = await request(app)
      .delete(`/api/v2/prod/fit-wrapped-reels/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);

    const afterDelete = await request(app)
      .get(`/api/v2/prod/fit-wrapped-reels/${id}`)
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
      .get('/api/v2/prod/fit-wrapped-reels/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: fit_wrapped_reel_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/fit-wrapped-reels')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
