import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import { createF09RebacTenantRouter } from '../../routes/v2/f09RebacTenantRoutes.js';

interface StoredPolicyRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  object_type: string;
  object_id: string;
  relation: string;
  subject_type: string;
  subject_id: string;
  effect: 'allow' | 'deny';
  caveat: Record<string, unknown>;
  status: 'active' | 'inactive' | 'archived';
  idempotency_key: string | null;
  payload_hash: string;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const TEST_SIGNING_SECRET = 'r14-f09-test-signing-secret-min-32-chars!!';

function createMockDbHarness(): {
  rows: StoredPolicyRow[];
  dbClientFactory: DbClientFactory;
} {
  const rows: StoredPolicyRow[] = [];

  const dbClientFactory: DbClientFactory = async (
    _tenantId: string
  ): Promise<DbClientLike> => ({
    query: async (
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResultLike> => {
      const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();

      if (normalized.startsWith('SELECT')) {
        if (normalized.includes('AND IDEMPOTENCY_KEY = $2')) {
          const tenantId = String(params[0] ?? '');
          const idem = String(params[1] ?? '');
          const matched = rows.filter(
            (r) =>
              r.tenant_id === tenantId &&
              r.idempotency_key === idem &&
              r.deleted_at === null
          );
          return { rows: matched.slice(0, 1), rowCount: matched.length };
        }

        if (normalized.includes('AND OBJECT_TYPE = $2')) {
          const tenantId = String(params[0] ?? '');
          const objectType = String(params[1] ?? '');
          const objectId = String(params[2] ?? '');
          const relation = String(params[3] ?? '');
          const subjectId = String(params[4] ?? '');
          const matched = rows.filter(
            (r) =>
              r.tenant_id === tenantId &&
              r.object_type === objectType &&
              r.object_id === objectId &&
              r.relation === relation &&
              r.subject_id === subjectId &&
              r.status === 'active' &&
              r.deleted_at === null
          );
          return { rows: matched, rowCount: matched.length };
        }

        if (normalized.includes('AND ID = $2')) {
          const tenantId = String(params[0] ?? '');
          const id = String(params[1] ?? '');
          const matched = rows.filter(
            (r) =>
              r.tenant_id === tenantId && r.id === id && r.deleted_at === null
          );
          return { rows: matched.slice(0, 1), rowCount: matched.length };
        }

        const tenantId = String(params[0] ?? '');
        const limit = Number(params[1] ?? 50);
        const matched = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice(0, limit);
        return { rows: matched, rowCount: matched.length };
      }

      if (normalized.startsWith('INSERT')) {
        const now = new Date().toISOString();
        const rawCaveat = params[8];
        const caveat =
          typeof rawCaveat === 'string'
            ? (JSON.parse(rawCaveat) as Record<string, unknown>)
            : {};

        const newRow: StoredPolicyRow = {
          id: String(params[0] ?? ''),
          tenant_id: String(params[1] ?? ''),
          object_type: String(params[2] ?? ''),
          object_id: String(params[3] ?? ''),
          relation: String(params[4] ?? ''),
          subject_type: String(params[5] ?? 'user'),
          subject_id: String(params[6] ?? ''),
          effect: params[7] === 'deny' ? 'deny' : 'allow',
          caveat,
          status:
            params[9] === 'inactive' || params[9] === 'archived'
              ? params[9]
              : 'active',
          idempotency_key: typeof params[10] === 'string' ? params[10] : null,
          payload_hash: String(params[11] ?? ''),
          version: 1,
          created_by: String(params[12] ?? ''),
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.unshift(newRow);
        return { rows: [newRow], rowCount: 1 };
      }

      if (normalized.startsWith('UPDATE')) {
        if (normalized.includes('SET DELETED_AT = NOW()')) {
          const tenantId = String(params[0] ?? '');
          const id = String(params[1] ?? '');
          const target = rows.find(
            (r) =>
              r.tenant_id === tenantId && r.id === id && r.deleted_at === null
          );
          if (!target) {
            return { rows: [], rowCount: 0 };
          }
          target.deleted_at = new Date().toISOString();
          target.status = 'archived';
          target.updated_at = target.deleted_at;
          return { rows: [{ id: target.id }], rowCount: 1 };
        }

        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const expectedVersion = Number(params[2] ?? 0);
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
        if (params[3] === 'allow' || params[3] === 'deny') {
          target.effect = params[3];
        }
        if (typeof params[4] === 'string') {
          target.relation = params[4];
        }
        if (typeof params[5] === 'string') {
          target.caveat = JSON.parse(params[5]) as Record<string, unknown>;
        }
        if (params[6] === 'active' || params[6] === 'inactive') {
          target.status = params[6];
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  });

  return { rows, dbClientFactory };
}

function createMockAuthExecutor(
  entries: { rawKey: string; referenceId: string; readOnly?: boolean }[]
): AuthDbExecutor {
  const byDigest = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    byDigest.set(sha256Hex(entry.rawKey), {
      id: `ak_${entry.referenceId}`,
      reference_id: entry.referenceId,
      permissions: JSON.stringify(
        entry.readOnly ? { readOnly: true } : { roles: ['admin'] }
      ),
      enabled: true,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
  }

  return {
    query: async (_sql: string, params: unknown[] = []) => {
      const digest = String(params[0] ?? '');
      const found = byDigest.get(digest);
      return { rows: found ? [found] : [] };
    },
  };
}

function issueBearer(
  tenantId: string,
  role: 'admin' | 'viewer' = 'admin'
): string {
  return signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: [role],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

function buildTestApp(opts?: {
  resilienceController?: TenantResilienceController;
  authExecutor?: AuthDbExecutor;
}) {
  const harness = createMockDbHarness();
  const app = express();
  app.use(express.json());
  const router = createF09RebacTenantRouter({
    dbClientFactory: harness.dbClientFactory,
    resilienceController: opts?.resilienceController,
    authGuardOptions: {
      signingSecret: TEST_SIGNING_SECRET,
      dbExecutor: opts?.authExecutor,
    },
  });
  app.use('/api/v2/rebac-isolation', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation',
    router
  );
  return { app, harness };
}

describe('R14-F09 R22 Authzed ReBAC & Tenant Isolation production routes', () => {
  it('returns 200 on /healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/rebac-isolation/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe('ok');
    expect(res.body.feature).toBe('R14-F09');
  });

  it('rejects unauthenticated requests, spoofable role headers, tenant mismatch, and read-only API keys', async () => {
    const readOnlyApiKey = 'sf_readonly_key_tenant_a';
    const authExecutor = createMockAuthExecutor([
      { rawKey: readOnlyApiKey, referenceId: 'tenant-a', readOnly: true },
    ]);
    const { app } = buildTestApp({ authExecutor });
    const bearerA = issueBearer('tenant-a');

    const unauthRes = await request(app).get(
      '/api/v2/rebac-isolation/policies'
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers['cache-control']).toBe('no-store');

    const spoofRes = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .set('x-actor-roles', 'owner');
    expect(spoofRes.status).toBe(401);

    const mismatchRes = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .set('x-tenant-id', 'tenant-b');
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error.code).toBe('TENANT_HEADER_MISMATCH');

    const readOnlyWriteRes = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('x-api-key', readOnlyApiKey)
      .send({
        object_type: 'workout_plan',
        object_id: 'plan-1',
        relation: 'viewer',
        subject_id: 'user-1',
      });
    expect(readOnlyWriteRes.status).toBe(403);
    expect(readOnlyWriteRes.body.error.code).toBe('FORBIDDEN_ROLE');
  });

  it('returns 400 on invalid Zod payloads for create, check, and patch', async () => {
    const { app } = buildTestApp();
    const bearerA = issueBearer('tenant-a');

    const badCreate = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'invalid space!',
        object_id: '',
        relation: 'viewer',
        subject_id: 'user-1',
        effect: 'maybe',
      });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error.code).toBe('VALIDATION_ERROR');

    const badCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'workout_plan',
        object_id: 'plan-1',
        relation: 'viewer',
      });
    expect(badCheck.status).toBe(400);

    const badPatch = await request(app)
      .patch('/api/v2/rebac-isolation/policies/pol-1')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({ expected_version: 0, effect: 'deny' });
    expect(badPatch.status).toBe(400);
  });

  it('creates a ReBAC tuple with 201, replays with Idempotency-Key, and emits CloudEvents 1.0', async () => {
    const { app } = buildTestApp();
    const bearerA = issueBearer('tenant-a');

    const payload = {
      object_type: 'nutrition_log',
      object_id: 'log-42',
      relation: 'editor',
      subject_type: 'user',
      subject_id: 'coach-7',
      effect: 'allow' as const,
      caveat: { region: 'us-east' },
    };

    const first = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .set('Idempotency-Key', 'idem-f09-create-1')
      .send(payload);

    expect(first.status).toBe(201);
    expect(first.body.replayed).toBe(false);
    expect(first.body.policy.tenant_id).toBe('tenant-a');
    expect(first.body.policy.version).toBe(1);
    expect(first.body.event.specversion).toBe('1.0');
    expect(first.body.event.type).toBe(
      'com.vitatalent.r14.r22_authzed_rebac_tenant_isolation.v1'
    );

    const replay = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .set('Idempotency-Key', 'idem-f09-create-1')
      .send(payload);

    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.policy.id).toBe(first.body.policy.id);

    const listRes = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
  });

  it('evaluates allow, deny-overrides-allow, and strict cross-tenant isolation on POST /check', async () => {
    const { app } = buildTestApp();
    const bearerA = issueBearer('tenant-a');
    const bearerB = issueBearer('tenant-b');

    const defaultCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
      });
    expect(defaultCheck.status).toBe(200);
    expect(defaultCheck.body.allowed).toBe(false);
    expect(defaultCheck.body.decision).toBe('default_deny');

    const allowCreate = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
        effect: 'allow',
      });
    expect(allowCreate.status).toBe(201);

    const allowCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
      });
    expect(allowCheck.status).toBe(200);
    expect(allowCheck.body.allowed).toBe(true);
    expect(allowCheck.body.decision).toBe('allow');

    // Cross-tenant isolation: tenant-b cannot read tenant-a's tuple or get allow
    const crossTenantCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerB}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
      });
    expect(crossTenantCheck.status).toBe(200);
    expect(crossTenantCheck.body.allowed).toBe(false);
    expect(crossTenantCheck.body.decision).toBe('default_deny');

    const crossTenantGet = await request(app)
      .get(`/api/v2/rebac-isolation/policies/${allowCreate.body.policy.id}`)
      .set('Authorization', `Bearer ${bearerB}`);
    expect(crossTenantGet.status).toBe(404);

    // Deny-overrides-allow within tenant-a
    const denyCreate = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
        effect: 'deny',
      });
    expect(denyCreate.status).toBe(201);

    const denyCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-100',
        relation: 'read',
        subject_id: 'member-9',
      });
    expect(denyCheck.status).toBe(200);
    expect(denyCheck.body.allowed).toBe(false);
    expect(denyCheck.body.decision).toBe('deny');
    expect(denyCheck.body.denyPolicyIds).toContain(denyCreate.body.policy.id);
    expect(denyCheck.body.allowPolicyIds).toContain(allowCreate.body.policy.id);
  });

  it('enforces optimistic locking (409/200) on PATCH and non-resurrection (404) after DELETE', async () => {
    const { app } = buildTestApp();
    const bearerA = issueBearer('tenant-a');

    const created = await request(app)
      .post('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'coach_note',
        object_id: 'note-7',
        relation: 'write',
        subject_id: 'coach-2',
        effect: 'allow',
      });
    const policyId = created.body.policy.id as string;

    const conflict = await request(app)
      .patch(`/api/v2/rebac-isolation/policies/${policyId}`)
      .set('Authorization', `Bearer ${bearerA}`)
      .send({ expected_version: 99, effect: 'deny' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('OPTIMISTIC_LOCK_CONFLICT');
    expect(conflict.body.current_version).toBe(1);

    const updated = await request(app)
      .patch(`/api/v2/rebac-isolation/policies/${policyId}`)
      .set('Authorization', `Bearer ${bearerA}`)
      .send({ expected_version: 1, effect: 'deny', status: 'inactive' });
    expect(updated.status).toBe(200);
    expect(updated.body.policy.version).toBe(2);
    expect(updated.body.policy.effect).toBe('deny');
    expect(updated.body.policy.status).toBe('inactive');

    const delFirst = await request(app)
      .delete(`/api/v2/rebac-isolation/policies/${policyId}`)
      .set('Authorization', `Bearer ${bearerA}`);
    expect(delFirst.status).toBe(200);
    expect(delFirst.body.deleted).toBe(true);

    const getAfterDelete = await request(app)
      .get(`/api/v2/rebac-isolation/policies/${policyId}`)
      .set('Authorization', `Bearer ${bearerA}`);
    expect(getAfterDelete.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/rebac-isolation/policies/${policyId}`)
      .set('Authorization', `Bearer ${bearerA}`);
    expect(delAgain.status).toBe(404);
  });

  it('streams policy snapshot via SSE on GET /policies/:id/stream', async () => {
    const { app } = buildTestApp();
    const bearerA = issueBearer('tenant-a');

    const created = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation/policies'
      )
      .set('Authorization', `Bearer ${bearerA}`)
      .send({
        object_type: 'biometric_record',
        object_id: 'bio-99',
        relation: 'owner',
        subject_id: 'tenant-a',
        effect: 'allow',
      });
    const policyId = created.body.policy.id as string;

    const streamRes = await request(app)
      .get(
        `/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation/policies/${policyId}/stream`
      )
      .set('Authorization', `Bearer ${bearerA}`);

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.headers['cache-control']).toBe('no-store');
    expect(streamRes.text).toContain('event: rebac.policy.snapshot');
    expect(streamRes.text).toContain(
      'com.vitatalent.r14.r22_authzed_rebac_tenant_isolation.v1'
    );
    expect(streamRes.text).toContain('event: rebac.stream.complete');
  });

  it('enforces per-tenant 429 rate limiting and 503 degraded fail-closed isolation', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = buildTestApp({ resilienceController: resilience });
    const bearerA = issueBearer('tenant-a');
    const bearerB = issueBearer('tenant-b');

    const r1 = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`);
    const r2 = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`);
    const r3 = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerA}`);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    // Tenant B remains unaffected by Tenant A's rate limit exhaustion
    const tenantBRes = await request(app)
      .get('/api/v2/rebac-isolation/policies')
      .set('Authorization', `Bearer ${bearerB}`);
    expect(tenantBRes.status).toBe(200);

    // Per-tenant degraded mode fails closed on POST /check
    resilience.setTenantDegraded('tenant-b', true);
    const degradedCheck = await request(app)
      .post('/api/v2/rebac-isolation/check')
      .set('Authorization', `Bearer ${bearerB}`)
      .send({
        object_type: 'meal_plan',
        object_id: 'mp-1',
        relation: 'read',
        subject_id: 'member-1',
      });
    expect(degradedCheck.status).toBe(503);
    expect(degradedCheck.body.degraded).toBe(true);
    expect(degradedCheck.body.allowed).toBe(false);
    expect(degradedCheck.body.decision).toBe('default_deny');
  });
});
