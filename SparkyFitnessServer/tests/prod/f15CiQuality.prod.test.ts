import express, { type Express } from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import { createF15CiQualityRouter } from '../../routes/v2/f15CiQualityRoutes.js';

const TEST_SIGNING_SECRET = 'r14-f15-prod-test-signing-secret-32chars';
const TENANT_A = 'tenant-alpha-ci';
const TENANT_B = 'tenant-beta-ci';

interface SnapshotRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  suite_name: string;
  commit_sha: string;
  branch: string;
  environment: string;
  status: string;
  tests_passed: number;
  tests_failed: number;
  tests_skipped: number;
  p95_latency_ms: number;
  error_rate_pct: number;
  coverage_pct: number;
  contract_violations: number;
  regression_count: number;
  metrics: Record<string, unknown>;
  idempotency_key: string | null;
  request_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockPgClientFactory(rows: SnapshotRow[]): DbClientFactory {
  return async (_tenantId: string): Promise<DbClientLike> => ({
    query: async (sql: string, params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const key = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('INSERT INTO public.r14_f15_ci_quality_snapshots')
      ) {
        const now = new Date().toISOString();
        const parsedMetrics =
          typeof params[15] === 'string'
            ? (JSON.parse(params[15]) as Record<string, unknown>)
            : {};
        const newRow: SnapshotRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          suite_name: String(params[2]),
          commit_sha: String(params[3]),
          branch: String(params[4]),
          environment: String(params[5]),
          status: String(params[6]),
          tests_passed: Number(params[7]),
          tests_failed: Number(params[8]),
          tests_skipped: Number(params[9]),
          p95_latency_ms: Number(params[10]),
          error_rate_pct: Number(params[11]),
          coverage_pct: Number(params[12]),
          contract_violations: Number(params[13]),
          regression_count: Number(params[14]),
          metrics: parsedMetrics,
          idempotency_key:
            params[16] === null || params[16] === undefined
              ? null
              : String(params[16]),
          request_hash: String(params[17]),
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.push(newRow);
        return { rows: [{ ...newRow }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0]);
        const limit = Number(params[1]);
        const matched = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice()
          .reverse()
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f15_ci_quality_snapshots') &&
        normalized.includes('SET deleted_at = NOW()')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        target.deleted_at = now;
        target.updated_at = now;
        return { rows: [{ id: target.id }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f15_ci_quality_snapshots') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }

        const setMatch = normalized.match(/SET (.+) WHERE/);
        if (setMatch && setMatch[1]) {
          const clauses = setMatch[1].split(',').map((c) => c.trim());
          for (const clause of clauses) {
            const paramMatch = clause.match(
              /^(\w+)\s*=\s*\$(\d+)(?:::jsonb)?$/
            );
            if (paramMatch && paramMatch[1] && paramMatch[2]) {
              const col = paramMatch[1];
              const paramIndex = Number(paramMatch[2]) - 1;
              const rawVal = params[paramIndex];
              if (col === 'metrics' && typeof rawVal === 'string') {
                target.metrics = JSON.parse(rawVal) as Record<string, unknown>;
              } else if (col === 'status') {
                target.status = String(rawVal);
              } else if (
                col === 'tests_passed' ||
                col === 'tests_failed' ||
                col === 'tests_skipped' ||
                col === 'p95_latency_ms' ||
                col === 'error_rate_pct' ||
                col === 'coverage_pct' ||
                col === 'contract_violations' ||
                col === 'regression_count'
              ) {
                target[col] = Number(rawVal);
              }
            }
          }
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock PG client: ${normalized}`);
    },
    release: () => undefined,
  });
}

function createMockAuthDbExecutor(
  apiKeyRecords: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    query: async (_sql: string, params: unknown[] = []) => {
      const keyHash = typeof params[0] === 'string' ? params[0] : '';
      const record = apiKeyRecords.get(keyHash);
      return { rows: record ? [record] : [] };
    },
  };
}

function makeBearerToken(
  tenantId: string,
  roles: ProdRole[] = ['member']
): string {
  return signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

describe('R14-F15 Automated Contract, Load & Regression CI Suite (prod)', () => {
  let app: Express;
  let rows: SnapshotRow[];
  let apiKeyStore: Map<string, Record<string, unknown>>;
  let resilience: TenantResilienceController;
  const readOnlyApiKey = 'sf_readonly_ci_quality_key_001';

  beforeEach(() => {
    rows = [];
    apiKeyStore = new Map<string, Record<string, unknown>>([
      [
        sha256Hex(readOnlyApiKey),
        {
          id: 'key-ro-1',
          reference_id: TENANT_A,
          permissions: JSON.stringify({ readOnly: true }),
          enabled: true,
          expires_at: null,
        },
      ],
    ]);

    resilience = new TenantResilienceController({
      maxTokens: 25,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });

    const router = createF15CiQualityRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });

    app = express();
    app.use(express.json());
    app.use('/api/v2/ci-quality', router);
    app.use(
      '/api/v2/rj_sparky_fitness/automated-contract-load-regression-ci-suite',
      router
    );
  });

  it('serves /healthz on both dedicated routes with Cache-Control: no-store', async () => {
    const res1 = await request(app).get('/api/v2/ci-quality/healthz');
    expect(res1.status).toBe(200);
    expect(res1.headers['cache-control']).toBe('no-store');
    expect(res1.body.status).toBe('ok');
    expect(res1.body.feature).toBe('R14-F15');

    const res2 = await request(app).get(
      '/api/v2/rj_sparky_fitness/automated-contract-load-regression-ci-suite/healthz'
    );
    expect(res2.status).toBe(200);
    expect(res2.body.service).toBe(
      'automated-contract-load-regression-ci-suite'
    );
  });

  it('returns 401 when unauthenticated or when spoofable role headers are sent', async () => {
    const missingAuth = await request(app).get('/api/v2/ci-quality/snapshots');
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.headers['cache-control']).toBe('no-store');

    const spoofedHeader = await request(app)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedHeader.status).toBe(401);
  });

  it('returns 403 for viewer role, read-only API key writes, and cross-tenant header mismatch', async () => {
    const viewerToken = makeBearerToken(TENANT_A, ['viewer']);
    const viewerWrite = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        suite_name: 'contract-suite',
        commit_sha: 'abc1234',
        tests_passed: 10,
        tests_failed: 0,
      });
    expect(viewerWrite.status).toBe(403);

    const roKeyWrite = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('x-api-key', readOnlyApiKey)
      .send({
        suite_name: 'contract-suite',
        commit_sha: 'abc1234',
        tests_passed: 10,
        tests_failed: 0,
      });
    expect(roKeyWrite.status).toBe(403);

    const roKeyRead = await request(app)
      .get('/api/v2/ci-quality/snapshots')
      .set('x-api-key', readOnlyApiKey);
    expect(roKeyRead.status).toBe(200);

    const crossTenant = await request(app)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-tenant-id', TENANT_B);
    expect(crossTenant.status).toBe(403);
  });

  it('returns 400 on invalid create and patch payloads', async () => {
    const token = makeBearerToken(TENANT_A);

    const badCreate = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        suite_name: '',
        commit_sha: 'ab',
        tests_failed: -2,
      });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error.code).toBe('INVALID_PAYLOAD');

    const badPatch = await request(app)
      .patch('/api/v2/ci-quality/snapshots/nonexistent-id')
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 0,
      });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('INVALID_PAYLOAD');
  });

  it('creates snapshots with pass/fail status derivation, CloudEvents 1.0, and idempotent replay', async () => {
    const token = makeBearerToken(TENANT_A);

    const passPayload = {
      suite_name: 'r14-contract-load-suite',
      commit_sha: '9f8e7d6c5b4a',
      branch: 'main',
      environment: 'staging',
      tests_passed: 142,
      tests_failed: 0,
      tests_skipped: 1,
      p95_latency_ms: 84.5,
      error_rate_pct: 0.1,
      coverage_pct: 91.4,
      contract_violations: 0,
      regression_count: 0,
      metrics: { rps: 450 },
    };

    const createPass = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-pass-001')
      .send(passPayload);

    expect(createPass.status).toBe(201);
    expect(createPass.headers['cache-control']).toBe('no-store');
    expect(createPass.body.idempotentReplay).toBe(false);
    expect(createPass.body.data.status).toBe('passed');
    expect(createPass.body.data.version).toBe(1);
    expect(createPass.body.event.specversion).toBe('1.0');
    expect(createPass.body.event.type).toBe(
      'com.vitatalent.r14.automated_contract_load_regression_ci_suite.v1'
    );

    const replayPass = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-pass-001')
      .send(passPayload);

    expect(replayPass.status).toBe(200);
    expect(replayPass.headers['idempotency-replayed']).toBe('true');
    expect(replayPass.body.idempotentReplay).toBe(true);
    expect(replayPass.body.data.id).toBe(createPass.body.data.id);
    expect(rows.length).toBe(1);

    const createFail = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        suite_name: 'r14-regression-suite',
        commit_sha: '1a2b3c4d5e6f',
        status: 'passed',
        tests_passed: 100,
        tests_failed: 3,
      });

    expect(createFail.status).toBe(201);
    expect(createFail.body.data.status).toBe('failed');
    expect(createFail.body.data.tests_failed).toBe(3);
  });

  it('enforces optimistic locking (409 on stale version, 200 on matching version)', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        suite_name: 'load-regression',
        commit_sha: 'deadbeef1234',
        tests_passed: 50,
        tests_failed: 0,
      });
    const id = String(created.body.data.id);

    const stalePatch = await request(app)
      .patch(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 99,
        p95_latency_ms: 120,
      });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(stalePatch.body.current_version).toBe(1);

    const okPatch = await request(app)
      .patch(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 1,
        p95_latency_ms: 112.5,
        tests_failed: 1,
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.data.version).toBe(2);
    expect(okPatch.body.data.p95_latency_ms).toBe(112.5);
    expect(okPatch.body.data.status).toBe('failed');
  });

  it('soft-deletes snapshots and prevents resurrection (404 on subsequent reads/updates/deletes)', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        suite_name: 'delete-check',
        commit_sha: 'cafe1234',
        tests_passed: 12,
        tests_failed: 0,
      });
    const id = String(created.body.data.id);

    const delRes = await request(app)
      .delete(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const getAfter = await request(app)
      .get(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expected_version: 1, coverage_pct: 95 });
    expect(patchAfter.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/ci-quality/snapshots/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting without impacting other tenants', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });
    const tightRouter = createF15CiQualityRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience: tightResilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });
    const tightApp = express();
    tightApp.use(express.json());
    tightApp.use('/api/v2/ci-quality', tightRouter);

    const tokenA = makeBearerToken(TENANT_A);
    const tokenB = makeBearerToken(TENANT_B);

    const r1 = await request(tightApp)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r1.status).toBe(200);

    const r2 = await request(tightApp)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r2.status).toBe(200);

    const r3 = await request(tightApp)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    const rOtherTenant = await request(tightApp)
      .get('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(rOtherTenant.status).toBe(200);
  });

  it('streams snapshot state and CloudEvent via SSE on GET /snapshots/:id/stream', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/ci-quality/snapshots')
      .set('Authorization', `Bearer ${token}`)
      .send({
        suite_name: 'sse-suite',
        commit_sha: 'beef5678',
        tests_passed: 88,
        tests_failed: 0,
      });
    const id = String(created.body.data.id);

    const sseRes = await request(app)
      .get(`/api/v2/ci-quality/snapshots/${id}/stream`)
      .set('Authorization', `Bearer ${token}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: snapshot.state');
    expect(sseRes.text).toContain('event: snapshot.cloudevent');
    expect(sseRes.text).toContain(
      'com.vitatalent.r14.automated_contract_load_regression_ci_suite.v1'
    );
  });
});
