import { createHash, randomUUID } from 'node:crypto';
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
import { createF52CycleSyncedRouter } from '../../routes/v2/f52CycleSyncedRoutes.js';
import {
  type CyclePhase,
  type F52CycleSyncedPlanRow,
  F52CycleSyncedRepository,
} from '../../wellness/cycle/f52CycleSyncedRepository.js';

const TEST_SECRET =
  'test-batch11-f52-secret-with-high-entropy-64-chars-0123456789abcd';
const TENANT_A = '11111111-1111-4111-8111-111111111152';
const WRITE_KEY = 'sk_live_f52_write_key_001';

function createMockDbHarness(options?: { failList?: boolean }) {
  const rows: F52CycleSyncedPlanRow[] = [];
  const apiKeyRows = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'key-f52-a',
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
        const row: F52CycleSyncedPlanRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          cycle_phase: String(params[2]) as CyclePhase,
          intensity_multiplier: Number(params[3]),
          e2ee_cipher_algo: String(params[4]) as 'AES-256-GCM',
          ciphertext_digest: String(params[5]),
          retention_lift_pct: Number(params[6]),
          status: String(params[7]),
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
        if (options?.failList) {
          throw new Error('simulated db outage');
        }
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
        sql.includes('UPDATE public.rj_sparky_fitness_cycle_synced_plans_f52')
      ) {
        const [
          id,
          tenantId,
          expectedVersion,
          cyclePhase,
          intensityMultiplier,
          retentionLiftPct,
          status,
          checksum,
        ] = params as [
          string,
          string,
          number,
          CyclePhase | null,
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
        if (cyclePhase !== null) {
          found.cycle_phase = cyclePhase;
        }
        if (intensityMultiplier !== null) {
          found.intensity_multiplier = intensityMultiplier;
        }
        if (retentionLiftPct !== null) {
          found.retention_lift_pct = retentionLiftPct;
        }
        if (status !== null) {
          found.status = status;
        }
        found.audit_checksum = checksum;
        found.version += 1;
        found.updated_at = new Date().toISOString();
        return { rows: [found] as unknown as Record<string, unknown>[] };
      }
      return { rows: [] };
    },
    release: () => undefined,
  });

  return { authDb, clientFactory, rows };
}

function buildApp(
  resilience?: TenantResilienceController,
  options?: { failList?: boolean }
) {
  const { authDb, clientFactory, rows } = createMockDbHarness(options);
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v2/prod/cycle-synced-training',
    createF52CycleSyncedRouter({
      repository: new F52CycleSyncedRepository(clientFactory),
      resilience,
      authOptions: { dbExecutor: authDb, signingSecret: TEST_SECRET },
    })
  );
  return { app, rows };
}

describe('R14-F52 Cycle-Synced Training & Hormonal Wellness (prod)', () => {
  it('returns 401 without valid API key and exposes public healthz', async () => {
    const { app } = buildApp();
    const health = await request(app).get(
      '/api/v2/prod/cycle-synced-training/healthz'
    );
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F52');
    expect(health.headers['cache-control']).toBe('no-store');

    const unauth = await request(app).get(
      '/api/v2/prod/cycle-synced-training/'
    );
    expect(unauth.status).toBe(401);
  });

  it('rejects requests containing plaintext_symptoms (400 E2EE_REQUIRED)', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'luteal',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'ZW5jcnlwdGVk',
        iv_b64: 'aXZfMTIzNA==',
        plaintext_symptoms: 'mild fatigue and cramps',
        retention_lift_pct: 32,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('E2EE_REQUIRED');
  });

  it('rejects non-AES-256-GCM cipher or missing ciphertext/iv (400 E2EE_REQUIRED)', async () => {
    const { app } = buildApp();
    const badAlgo = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'follicular',
        e2ee_cipher_algo: 'AES-128-CBC',
        ciphertext_b64: 'ZW5jcnlwdGVk',
        iv_b64: 'aXZfMTIzNA==',
        retention_lift_pct: 30,
      });
    expect(badAlgo.status).toBe(400);
    expect(badAlgo.body.error.code).toBe('E2EE_REQUIRED');

    const missingIv = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'follicular',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'ZW5jcnlwdGVk',
        retention_lift_pct: 30,
      });
    expect(missingIv.status).toBe(400);
    expect(missingIv.body.error.code).toBe('E2EE_REQUIRED');
  });

  it('creates plan with SHA-256 ciphertext_digest, phase default multiplier, and SLA flag', async () => {
    const { app, rows } = buildApp();
    const ciphertext = 'ZW5jcnlwdGVkX3BheWxvYWRfZjUy';
    const iv = 'bm9uY2VfMTJfYnl0ZXM=';
    const expectedDigest = createHash('sha256')
      .update(`${ciphertext}:${iv}`)
      .digest('hex');

    const synced = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'ovulatory',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: ciphertext,
        iv_b64: iv,
        retention_lift_pct: 31,
      });
    expect(synced.status).toBe(201);
    expect(synced.body.sla_met).toBe(true);
    expect(synced.body.item.status).toBe('synced');
    expect(synced.body.item.intensity_multiplier).toBe(1.1);
    expect(synced.body.item.ciphertext_digest).toBe(expectedDigest);
    expect(synced.body.event.specversion).toBe('1.0');
    expect(JSON.stringify(rows[0])).not.toContain(ciphertext);

    const breach = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'menstrual',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: ciphertext,
        iv_b64: iv,
        retention_lift_pct: 19,
      });
    expect(breach.status).toBe(201);
    expect(breach.body.sla_met).toBe(false);
    expect(breach.body.item.status).toBe('sla_breach');
    expect(breach.body.item.intensity_multiplier).toBe(0.75);
  });

  it('replays duplicate Idempotency-Key requests with 200', async () => {
    const { app } = buildApp();
    const payload = {
      cycle_phase: 'follicular',
      intensity_multiplier: 1.08,
      e2ee_cipher_algo: 'AES-256-GCM',
      ciphertext_b64: 'Zm9sbGljdWxhcl9jaXBoZXI=',
      iv_b64: 'aXZfZm9sbGljdWxhcg==',
      retention_lift_pct: 29,
    };

    const first = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f52-idem-1')
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.idempotent_replay).toBe(false);

    const replay = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'f52-idem-1')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
  });

  it('enforces optimistic locking (409 VERSION_CONFLICT)', async () => {
    const { app } = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'luteal',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'bHV0ZWFsX2NpcGhlcg==',
        iv_b64: 'aXZfbHV0ZWFs',
        retention_lift_pct: 28,
      });
    const id = created.body.item.id as string;

    const okPatch = await request(app)
      .patch(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, intensity_multiplier: 0.9 });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.item.version).toBe(2);
    expect(okPatch.body.event.specversion).toBe('1.0');

    const conflict = await request(app)
      .patch(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, intensity_multiplier: 0.8 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('enforces non-resurrection after soft delete (404)', async () => {
    const { app } = buildApp();
    const created = await request(app)
      .post('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY)
      .send({
        cycle_phase: 'menstrual',
        e2ee_cipher_algo: 'AES-256-GCM',
        ciphertext_b64: 'bWVuc3RydWFsX2NpcGhlcg==',
        iv_b64: 'aXZfbWVuc3RydWFs',
        retention_lift_pct: 30,
      });
    const id = created.body.item.id as string;

    const del = await request(app)
      .delete(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
    expect(del.body.event.specversion).toBe('1.0');

    const getAfter = await request(app)
      .get(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY)
      .send({ expected_version: 1, status: 'synced' });
    expect(patchAfter.status).toBe(404);

    const delAfter = await request(app)
      .delete(`/api/v2/prod/cycle-synced-training/${id}`)
      .set('x-api-key', WRITE_KEY);
    expect(delAfter.status).toBe(404);
  });

  it('handles rate limiting (429), degraded mode fallback, and SSE streaming', async () => {
    const degradedApp = buildApp(undefined, { failList: true }).app;
    const degradedRes = await request(degradedApp)
      .get('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY);
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.degraded_fallback_used).toBe(true);
    expect(degradedRes.body.status).toBe('degraded');

    const resilience = new TenantResilienceController({
      maxTokens: 2,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const { app } = buildApp(resilience);

    const sse = await request(app)
      .get('/api/v2/prod/cycle-synced-training/stream')
      .set('x-api-key', WRITE_KEY);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: cycle_synced_plan_snapshot');

    const second = await request(app)
      .get('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/prod/cycle-synced-training/')
      .set('x-api-key', WRITE_KEY);
    expect(limited.status).toBe(429);
  });
});
