import { registerProdV2Routes } from '../routes/v2/registerProdV2Routes.js';
import { getClient } from '../db/poolManager.js';
import {
  databaseSuite,
  useFeatureTenants,
  featureGuards,
  setCapacity,
  tenantA as TENANT_A,
  tenantB as TENANT_B,
} from './helpers/featurePostgres.js';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../middleware/prodAuthGuard.js';
import { createF09RebacTenantRouter } from '../routes/v2/f09RebacTenantRoutes.js';
const TEST_SIGNING_SECRET = 'r14-f09-test-signing-secret-min-32-chars!!';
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

function buildTestApp(opts?: { authExecutor?: AuthDbExecutor }) {
  const app = express();
  app.use(express.json());
  const router = createF09RebacTenantRouter({
    authGuardOptions: {
      signingSecret: TEST_SIGNING_SECRET,
      dbExecutor: opts?.authExecutor,
    },
  });
  app.use(
    [
      '/api/v2/rebac-isolation',
      '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation',
    ],
    ...featureGuards('f09', TEST_SIGNING_SECRET, opts?.authExecutor),
    router
  );
  return { app };
}
databaseSuite(
  'R14-F09 R22 Authzed ReBAC & Tenant Isolation production routes',
  () => {
    useFeatureTenants();
    it('checks R22 over HTTP only after a local allow, rejects conditional results and fails closed on outage', async () => {
      const { app } = buildTestApp();
      const url = '/api/v2/rebac-isolation';
      const auth = 'Bearer ' + issueBearer(TENANT_A);
      const tuple = {
        object_type: 'record',
        object_id: 'food-1',
        relation: 'read',
        subject_id: TENANT_B,
      };
      const seen: unknown[] = [];
      let status = 200,
        permissionship = 'PERMISSIONSHIP_HAS_PERMISSION';
      const api = express();
      api.use(express.json());
      api.post('/v1/permissions/check', (req, res) => {
        if (req.header('authorization') !== 'Bearer test-authzed') {
          res.sendStatus(401);
          return;
        }
        seen.push(req.body);
        res.status(status).json({ permissionship });
      });
      const server = createServer(api);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const address = server.address();
        if (!address || typeof address === 'string')
          throw Error('No local port');
        vi.stubEnv(
          'SPARKY_FITNESS_AUTHZED_URL',
          'http://127.0.0.1:' + String(address.port)
        );
        vi.stubEnv('SPARKY_FITNESS_AUTHZED_TOKEN', 'test-authzed');
        const check = () =>
          request(app)
            .post(url + '/check')
            .set('Authorization', auth)
            .send(tuple);
        expect((await check()).body.allowed).toBe(false);
        expect(seen).toHaveLength(0);
        await request(app)
          .post(url + '/policies')
          .set('Authorization', auth)
          .set('Idempotency-Key', 'r22-one')
          .send(tuple)
          .expect(201);
        expect((await check()).body.allowed).toBe(true);
        expect(seen[0]).toEqual({
          consistency: { fullyConsistent: true },
          resource: {
            objectType: 'record',
            objectId:
              TENANT_A +
              ':' +
              Buffer.from(tuple.object_id).toString('base64url'),
          },
          permission: 'read',
          subject: {
            object: {
              objectType: 'user',
              objectId:
                TENANT_A + ':' + Buffer.from(TENANT_B).toString('base64url'),
            },
          },
        });
        permissionship = 'PERMISSIONSHIP_CONDITIONAL_PERMISSION';
        expect((await check()).body.allowed).toBe(false);
        status = 503;
        expect((await check()).status).toBe(503);
      } finally {
        vi.unstubAllEnvs();
        server.closeAllConnections();
        server.close();
      }
    });
    it('blocks switching an active profile without delegation', async () => {
      const app = express();
      app.use((req, _res, next) => {
        req.authenticatedUserId = TENANT_B;
        req.activeUserId = TENANT_A;
        req.user = { role: 'coach' };
        next();
      });
      app.get(
        '/profile',
        ...featureGuards('f05', TEST_SIGNING_SECRET),
        (_req, res) => {
          res.sendStatus(200);
        }
      );
      await request(app).get('/profile').expect(403);
    });

    it('resolves nested memberships, deny precedence and immediate removal without cached decisions', async () => {
      const { app } = buildTestApp();
      const auth = 'Bearer ' + issueBearer(TENANT_A);
      const url = '/api/v2/rebac-isolation';
      const create = (body: Record<string, string>) =>
        request(app)
          .post(url + '/policies')
          .set('Authorization', auth)
          .send(body)
          .expect(201);
      const tuple = {
        object_type: 'workout_plan',
        object_id: 'plan',
        relation: 'read',
      };
      const check = () =>
        request(app)
          .post(url + '/check')
          .set('Authorization', auth)
          .send({ ...tuple, subject_id: TENANT_A })
          .expect(200);
      const edge = await create({
        object_type: 'group',
        object_id: 'team',
        relation: 'member',
        subject_id: TENANT_A,
      });
      await create({
        object_type: 'group',
        object_id: 'club',
        relation: 'member',
        subject_type: 'group',
        subject_id: 'team',
      });
      await create({ ...tuple, subject_type: 'group', subject_id: 'club' });
      expect((await check()).body.allowed).toBe(true);
      const block = await create({
        ...tuple,
        subject_id: TENANT_A,
        effect: 'deny',
      });
      expect((await check()).body.allowed).toBe(false);
      await request(app)
        .delete(url + '/policies/' + block.body.policy.id)
        .set('Authorization', auth)
        .expect(200);
      expect((await check()).body.allowed).toBe(true);
      await request(app)
        .patch(url + '/policies/' + edge.body.policy.id)
        .set('Authorization', auth)
        .send({ expected_version: 1, status: 'inactive' })
        .expect(200);
      expect((await check()).body.allowed).toBe(false);
    });
    it('checks the mounted alias and revokes delegated access in the app role', async () => {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.authenticatedUserId = TENANT_A;
        req.activeUserId = TENANT_A;
        req.user = { role: 'admin' };
        next();
      });
      await registerProdV2Routes(app);
      const url =
        '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation';
      const tuple = {
        object_type: 'fitness_feature',
        object_id: 'f05',
        subject_id: TENANT_B,
        relation: 'write',
      };
      const grant = await request(app)
        .post(url + '/policies')
        .send(tuple)
        .expect(201);
      const id = String(grant.body.policy.id);
      const db = await getClient(TENANT_A, TENANT_B);
      const granted = async () =>
        (
          await db.query(
            "SELECT public.r14_has_delegation($1,'f05',true) AS allowed",
            [TENANT_A]
          )
        ).rows[0].allowed;
      try {
        expect(await granted()).toBe(true);
        expect(
          (
            await request(app)
              .post(url + '/check')
              .send({ ...tuple, relation: 'read' })
          ).body.allowed
        ).toBe(true);
        const stream = url + '/policies/' + id + '/stream';
        const resumed = await request(app)
          .get(stream)
          .set('Last-Event-ID', id + ':1')
          .expect(200);
        expect(resumed.text).not.toContain('policy.snapshot');
        expect(resumed.text).toContain('id: ' + id + ':2');
        await request(app)
          .get(stream)
          .set('Last-Event-ID', id + ':2')
          .expect(204);
        await request(app)
          .patch(url + '/policies/' + id)
          .send({ status: 'inactive', expected_version: 1 })
          .expect(200);
        expect(await granted()).toBe(false);
        expect(
          (
            await request(app)
              .post(url + '/check')
              .send(tuple)
          ).body.allowed
        ).toBe(false);
      } finally {
        db.release();
      }
    });
    it('returns one creation, a matching concurrent replay and a conflict on a changed request', async () => {
      const { app } = buildTestApp();
      const data = {
        object_type: 'fitness_feature',
        object_id: 'f05',
        relation: 'read',
        subject_id: TENANT_B,
      };
      const send = (input: typeof data) =>
        request(app)
          .post('/api/v2/rebac-isolation/policies')
          .set('Authorization', 'Bearer ' + issueBearer(TENANT_A))
          .set('Idempotency-Key', 'race')
          .send(input);
      const [a, b] = await Promise.all([send(data), send(data)]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.policy.id).toBe(b.body.policy.id);
      expect((await send({ ...data, relation: 'write' })).status).toBe(409);
    });
    it('denies an unsupported caveat and rejects a deleted tuple replay across aliases', async () => {
      const { app } = buildTestApp();
      const token = 'Bearer ' + issueBearer(TENANT_A);
      const base = '/api/v2/rebac-isolation';
      const check = {
        object_type: 'meal',
        object_id: '123',
        relation: 'read',
        subject_id: TENANT_A,
      };
      const create = () =>
        request(app)
          .post(base + '/policies')
          .set('Authorization', token)
          .set('Idempotency-Key', 'caveated')
          .send({ ...check, caveat: { region: 'unverified' } });
      const first = await create();
      expect(first.status).toBe(201);
      const result = await request(app)
        .post(
          '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation/check'
        )
        .set('Authorization', token)
        .send(check);
      expect(result.status).toBe(200);
      expect(result.body.allowed).toBe(false);
      await request(app)
        .delete(base + '/policies/' + first.body.policy.id)
        .set('Authorization', token)
        .expect(200);
      expect((await create()).status).toBe(409);
    });
    it('returns 200 on /healthz with Cache-Control: no-store', async () => {
      const { app } = buildTestApp();
      const res = await request(app)
        .get('/api/v2/rebac-isolation/healthz')
        .set('Authorization', 'Bearer ' + issueBearer(TENANT_A));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.status).toBe('ok');
      expect(res.body.feature).toBe('R14-F09');
    });

    it('rejects unauthenticated requests, spoofable role headers, tenant mismatch, and read-only API keys', async () => {
      const readOnlyApiKey = 'sf_readonly_key_tenant_a';
      const authExecutor = createMockAuthExecutor([
        { rawKey: readOnlyApiKey, referenceId: TENANT_A, readOnly: true },
      ]);
      const { app } = buildTestApp({ authExecutor });
      const bearerA = issueBearer(TENANT_A);

      const unauthRes = await request(app).get(
        '/api/v2/rebac-isolation/policies'
      );
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.body.error.code).toBe('UNAUTHENTICATED');

      const spoofRes = await request(app)
        .get('/api/v2/rebac-isolation/policies')
        .set('Authorization', `Bearer ${bearerA}`)
        .set('x-actor-roles', 'owner');
      expect(spoofRes.status).toBe(401);

      const mismatchRes = await request(app)
        .get('/api/v2/rebac-isolation/policies')
        .set('Authorization', `Bearer ${bearerA}`)
        .set('x-tenant-id', TENANT_B);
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
      const bearerA = issueBearer(TENANT_A);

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
      const bearerA = issueBearer(TENANT_A);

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
      expect(first.body.policy.tenant_id).toBe(TENANT_A);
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
      const bearerA = issueBearer(TENANT_A);
      const bearerB = issueBearer(TENANT_B);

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
      expect(denyCheck.body.allowPolicyIds).toContain(
        allowCreate.body.policy.id
      );
    });

    it('enforces optimistic locking (409/200) on PATCH and non-resurrection (404) after DELETE', async () => {
      const { app } = buildTestApp();
      const bearerA = issueBearer(TENANT_A);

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
      const bearerA = issueBearer(TENANT_A);

      const created = await request(app)
        .post(
          '/api/v2/rj_sparky_fitness/r22-authzed-rebac-tenant-isolation/policies'
        )
        .set('Authorization', `Bearer ${bearerA}`)
        .send({
          object_type: 'biometric_record',
          object_id: 'bio-99',
          relation: 'owner',
          subject_id: TENANT_A,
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
      const { app } = buildTestApp();
      const bearerA = issueBearer(TENANT_A);
      const bearerB = issueBearer(TENANT_B);

      const r1 = await request(app)
        .get('/api/v2/rebac-isolation/policies')
        .set('Authorization', `Bearer ${bearerA}`);
      const r2 = await request(app)
        .get('/api/v2/rebac-isolation/policies')
        .set('Authorization', `Bearer ${bearerA}`);
      await setCapacity('f09', 0);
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
      await setCapacity('f09', 10, TENANT_B, true);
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
  }
);
