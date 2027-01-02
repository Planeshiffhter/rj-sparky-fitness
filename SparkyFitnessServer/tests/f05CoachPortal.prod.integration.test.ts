import {
  databaseSuite,
  useFeatureTenants,
  featureGuards,
  setCapacity,
  tenantA as TENANT_A,
  tenantB as TENANT_B,
  persistedCount,
} from './helpers/featurePostgres.js';
import express from 'express';
import { getRawOwnerPool } from '../db/poolManager.js';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it } from 'vitest';
import {
  computeSha256Hex,
  decryptAes256Gcm,
} from '../core/prod/batch1Runtime.js';
import { signHmacToken, type ProdRole } from '../middleware/prodAuthGuard.js';
import { createF05CoachPortalRouter } from '../routes/v2/f05CoachPortalRoutes.js';
const TEST_SIGNING_SECRET = 'r14-f05-test-signing-secret-32chars-min';
function buildBearer(
  tenantId: string,
  roles: ProdRole[],
  sub: string = tenantId
): string {
  const token = signHmacToken(
    {
      sub,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
  return `Bearer ${token}`;
}

function createTestApp(delegated = false, client = false) {
  const app = express();
  app.use(express.json());
  if (client)
    app.use((req, _res, next) => {
      req.authenticatedUserId = TENANT_A;
      req.activeUserId = TENANT_A;
      req.user = { role: 'member' };
      next();
    });
  if (delegated)
    app.use((req, _res, next) => {
      req.authenticatedUserId = TENANT_B;
      req.activeUserId = TENANT_A;
      req.user = { role: 'coach' };
      next();
    });
  app.use(
    [
      '/api/v2/coach-portals',
      '/api/v2/rj_sparky_fitness/coach-client-training-portals',
    ],
    ...featureGuards('f05', TEST_SIGNING_SECRET),
    createF05CoachPortalRouter({ signingSecret: TEST_SIGNING_SECRET })
  );
  return { app };
}
databaseSuite(
  'R14-F05 Coach-Client Training Portals — Production Backend',
  () => {
    useFeatureTenants();
    it('shares only a client-approved weekly count with the assigned coach and refuses withdrawn or altered reports', async () => {
      const client = createTestApp(false, true).app,
        coach = createTestApp(true).app;
      const db = getRawOwnerPool();
      await db.query(
        "INSERT INTO public.r14_f09_rebac_policies (tenant_id,created_by,subject_id,object_type,object_id,relation,effect,status,idempotency_key,payload_hash) VALUES ($1,$1,$2,'fitness_feature','f05','write','allow','active','share',repeat('a',64))",
        [TENANT_A, TENANT_B]
      );
      const url = '/api/v2/coach-portals/portals';
      const create = await request(coach)
        .post(url)
        .send({
          portal_name: 'Training',
          client_email: TENANT_A + '@example.test',
          coach_notes: 'Review',
          scopes: ['workouts:read'],
        })
        .expect(201);
      const id = String(create.body.portal.id),
        path = url + '/' + id + '/share';
      const scope = 'workouts:read';
      const read = () => request(coach).get(path).query({ scope });
      await read().expect(404);
      await request(coach)
        .post(path)
        .send({ scope, expected_version: 1 })
        .expect(403);
      await request(client)
        .post(path)
        .send({ scope: 'sleep:read', expected_version: 1 })
        .expect(404);
      const share = (key: string | null, expected_version: number) =>
        request(client).post(path).send({ scope: key, expected_version });
      expect((await share(scope, 1).expect(200)).body.portal.can_share).toBe(
        true
      );
      await share(scope, 1).expect(409);
      expect((await read().expect(200)).body.report).toMatchObject({
        scope,
        entries: 0,
        version: 2,
      });
      await request(coach)
        .get(path)
        .query({ scope: 'nutrition:read' })
        .expect(404);
      await db.query(
        "UPDATE public.r14_f05_portal_policies SET effect='deny' WHERE portal_id=$1",
        [id]
      );
      await read().expect(404);
      await db.query(
        "UPDATE public.r14_f05_portal_policies SET effect='allow' WHERE portal_id=$1",
        [id]
      );
      await db.query(
        "UPDATE public.r14_f05_coach_client_portals SET payload_json=jsonb_set(payload_json,'{sharedWeek,entries}','99') WHERE id=$1",
        [id]
      );
      await read().expect(404);
      await share(null, 2).expect(200);
      await read().expect(404);
      await share(scope, 3).expect(200);
      await read().expect(200);
      await request(coach)
        .patch(url + '/' + id)
        .send({ scopes: ['nutrition:read'], expected_version: 4 })
        .expect(200);
      await read().expect(404);
    });

    it('limits delegated reads to the assigned coach and checks revocation on each request', async () => {
      const { app } = createTestApp();
      const delegated = createTestApp(true).app;
      const url = '/api/v2/coach-portals/portals';
      const data = {
        portal_name: 'Private',
        client_email: 'client@example.com',
        coach_notes: 'Weekly plan',
        scopes: ['workouts:read'],
      };
      const owned = await request(app)
        .post(url)
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .send(data)
        .expect(201);
      await getRawOwnerPool().query(
        "INSERT INTO public.r14_f09_rebac_policies (tenant_id,created_by,subject_id,object_type,object_id,relation,effect,status,idempotency_key,payload_hash) VALUES ($1,$1,$2,'fitness_feature','f05','write','allow','active','grant',repeat('a',64))",
        [TENANT_A, TENANT_B]
      );
      expect(
        (await request(delegated).get(url).expect(200)).body.portals
      ).toEqual([]);
      await request(delegated)
        .get(url + '/' + owned.body.portal.id)
        .expect(404);
      await request(delegated)
        .delete(url + '/' + owned.body.portal.id)
        .expect(404);
      const assigned = await request(delegated)
        .post(url)
        .send({ ...data, portal_name: 'Training' })
        .expect(201);
      expect(
        (await request(delegated).get(url).expect(200)).body.portals
      ).toHaveLength(1);
      await getRawOwnerPool().query(
        "UPDATE public.r14_f09_rebac_policies SET status='inactive' WHERE tenant_id=$1",
        [TENANT_A]
      );
      await request(delegated)
        .get(url + '/' + assigned.body.portal.id)
        .expect(403);
    });
    it('removes policies on pause, restores only valid scopes, and makes revocation final', async () => {
      const { app } = createTestApp();
      const auth = buildBearer(TENANT_A, ['coach']);
      const url = '/api/v2/coach-portals/portals';
      const data = {
        portal_name: 'Private',
        client_email: 'client@example.com',
        coach_notes: 'Weekly plan',
        scopes: ['workouts:read'],
      };
      await request(app)
        .post(url)
        .set('Authorization', auth)
        .send({ ...data, scopes: ['admin:write'] })
        .expect(400);
      const created = await request(app)
        .post(url)
        .set('Authorization', auth)
        .send(data)
        .expect(201);
      const patch = (status: string, expected_version: number) =>
        request(app)
          .patch(url + '/' + created.body.portal.id)
          .set('Authorization', auth)
          .send({ status, expected_version });
      await patch('paused', 1).expect(200);
      expect(await persistedCount('r14_f05_portal_policies')).toBe(0);
      await patch('active', 2).expect(200);
      expect(await persistedCount('r14_f05_portal_policies')).toBe(1);
      const revoked = await patch('revoked', 3).expect(200);
      expect(revoked.body.grant_signature).toBeNull();
      expect(await persistedCount('r14_f05_portal_policies')).toBe(0);
      await patch('active', 4).expect(409);
    });
    it('returns one creation, a matching concurrent replay and a conflict on a changed request', async () => {
      const { app } = createTestApp();
      const data = {
        portal_name: 'Weekly plan',
        client_email: 'athlete@example.test',
        coach_notes: 'Plan',
        scopes: ['workouts:read'],
      };
      const send = (input: typeof data) =>
        request(app)
          .post('/api/v2/coach-portals/portals')
          .set('Authorization', buildBearer(TENANT_A, ['coach']))
          .set('Idempotency-Key', 'race')
          .send(input);
      const [a, b] = await Promise.all([send(data), send(data)]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.portal.id).toBe(b.body.portal.id);
      expect((await send({ ...data, coach_notes: 'Different' })).status).toBe(
        409
      );
    });
    it('rejects a signed bearer trying to act as a different client', async () => {
      const { app } = createTestApp();
      await request(app)
        .get('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach'], TENANT_B))
        .expect(403);
    });
    it('returns 401 when credentials are missing or spoofed role headers are supplied', async () => {
      const { app } = createTestApp();

      const missingRes = await request(app).get(
        '/api/v2/coach-portals/portals'
      );
      expect(missingRes.status).toBe(401);
      expect(missingRes.body.error.code).toBe('UNAUTHENTICATED');

      const spoofedRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .set('x-actor-roles', 'owner')
        .send({
          portal_name: 'Strength Block',
          client_email: 'athlete@example.com',
          coach_notes: 'Focus on progressive overload.',
          scopes: ['workouts:read'],
        });
      expect(spoofedRes.status).toBe(401);
      expect(spoofedRes.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('returns 403 for member/viewer roles on coach write endpoints and for tenant mismatch', async () => {
      const { app } = createTestApp();
      const payload = {
        portal_name: 'Hypertrophy Portal',
        client_email: 'client@example.com',
        coach_notes: 'Weekly check-in every Friday.',
        scopes: ['workouts:read', 'nutrition:read'],
      };

      const memberRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['member']))
        .send(payload);
      expect(memberRes.status).toBe(403);
      expect(memberRes.body.error.code).toBe('FORBIDDEN_ROLE');

      const viewerRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['viewer']))
        .send(payload);
      expect(viewerRes.status).toBe(403);
      expect(viewerRes.body.error.code).toBe('FORBIDDEN_ROLE');

      const mismatchRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .set('x-tenant-id', 'other-tenant-999')
        .send(payload);
      expect(mismatchRes.status).toBe(403);
      expect(mismatchRes.body.error.code).toBe('TENANT_HEADER_MISMATCH');
    });

    it('returns 400 for invalid email or malformed payload', async () => {
      const { app } = createTestApp();

      const invalidEmailRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .send({
          portal_name: 'Marathon Prep',
          client_email: 'not-an-email',
          coach_notes: 'Build aerobic base.',
          scopes: ['workouts:read'],
        });
      expect(invalidEmailRes.status).toBe(400);
      expect(invalidEmailRes.body.error.code).toBe('VALIDATION_ERROR');

      const emptyScopesRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .send({
          portal_name: 'A',
          client_email: 'runner@example.com',
          coach_notes: '',
          scopes: [],
        });
      expect(emptyScopesRes.status).toBe(400);
      expect(emptyScopesRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('creates portal with AES-256-GCM notes, SHA-256 email, HMAC grant, CloudEvents 1.0, and Idempotency-Key dedup without leaking secrets or PII', async () => {
      const { app } = createTestApp();
      const plaintextEmail = 'Athlete.Jane@Example.com';
      const plaintextNotes = 'Confidential knee rehab progression — week 3.';

      const createRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .set('Idempotency-Key', 'idem-portal-001')
        .send({
          portal_name: 'Jane Rehab & Strength',
          client_email: plaintextEmail,
          coach_notes: plaintextNotes,
          scopes: ['workouts:read', 'checkins:read'],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.idempotent_replay).toBe(false);
      expect(createRes.body.grant_signature).toMatch(/^[0-9a-f]{64}$/);
      expect(createRes.body.portal.client_email_hash).toBe(
        computeSha256Hex(plaintextEmail.trim().toLowerCase())
      );
      expect(createRes.body.portal.coach_notes_encrypted.algorithm).toBe(
        'aes-256-gcm'
      );

      const decryptedNotes = decryptAes256Gcm(
        {
          ciphertext: createRes.body.portal.coach_notes_encrypted.ciphertext,
          iv: createRes.body.portal.coach_notes_encrypted.iv,
          authTag: createRes.body.portal.coach_notes_encrypted.auth_tag,
        },
        TEST_SIGNING_SECRET
      );
      expect(decryptedNotes).toBe(plaintextNotes);

      const serializedResponse = JSON.stringify(createRes.body);
      expect(serializedResponse).not.toContain(plaintextEmail);
      expect(serializedResponse).not.toContain(plaintextEmail.toLowerCase());
      expect(serializedResponse).not.toContain(plaintextNotes);
      expect(serializedResponse).not.toContain(TEST_SIGNING_SECRET);

      expect(createRes.body.event.specversion).toBe('1.0');
      expect(createRes.body.event.type).toBe(
        'com.sparkyfitness.r14.f05.portal.created'
      );
      expect(createRes.body.event.subject).toBe(createRes.body.portal.id);

      expect(await persistedCount('r14_f05_coach_client_portals')).toBe(1);
      expect(await persistedCount('r14_f05_portal_policies')).toBe(2);

      const replayRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', buildBearer(TENANT_A, ['coach']))
        .set('Idempotency-Key', 'idem-portal-001')
        .send({
          portal_name: 'Jane Rehab & Strength',
          client_email: plaintextEmail,
          coach_notes: plaintextNotes,
          scopes: ['workouts:read', 'checkins:read'],
        });

      expect(replayRes.status).toBe(200);
      expect(replayRes.body.idempotent_replay).toBe(true);
      expect(replayRes.body.portal.id).toBe(createRes.body.portal.id);
      expect(await persistedCount('r14_f05_coach_client_portals')).toBe(1);
    });

    it('enforces optimistic locking with 409 VERSION_CONFLICT on stale expected_version', async () => {
      const { app } = createTestApp();
      const coachAuth = buildBearer(TENANT_A, ['coach']);

      const createRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', coachAuth)
        .send({
          portal_name: 'Powerlifting Peak',
          client_email: 'lifter@example.com',
          coach_notes: 'RPE 8 singles.',
          scopes: ['workouts:read'],
        });
      expect(createRes.status).toBe(201);
      const portalId = String(createRes.body.portal.id);

      const updateRes = await request(app)
        .patch(`/api/v2/coach-portals/portals/${portalId}`)
        .set('Authorization', coachAuth)
        .send({
          portal_name: 'Powerlifting Peak v2',
          expected_version: 1,
        });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.portal.version).toBe(2);

      const conflictRes = await request(app)
        .patch(`/api/v2/coach-portals/portals/${portalId}`)
        .set('Authorization', coachAuth)
        .send({
          portal_name: 'Stale Write Attempt',
          expected_version: 1,
        });
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('executes cascading delete of policies and prevents portal resurrection on subsequent GET', async () => {
      const { app } = createTestApp();
      const coachAuth = buildBearer(TENANT_A, ['coach']);
      const memberAuth = buildBearer(TENANT_A, ['member']);

      const createRes = await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', coachAuth)
        .send({
          portal_name: 'Triathlon Base',
          client_email: 'tri@example.com',
          coach_notes: 'Zone 2 bike + swim drills.',
          scopes: ['workouts:read', 'sleep:read'],
        });
      expect(createRes.status).toBe(201);
      const portalId = String(createRes.body.portal.id);
      expect(await persistedCount('r14_f05_portal_policies')).toBe(2);

      const deleteRes = await request(app)
        .delete(`/api/v2/coach-portals/portals/${portalId}`)
        .set('Authorization', coachAuth);
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.deleted).toBe(true);
      expect(await persistedCount('r14_f05_portal_policies')).toBe(0);

      const getAfterDeleteRes = await request(app)
        .get(`/api/v2/coach-portals/portals/${portalId}`)
        .set('Authorization', memberAuth);
      expect(getAfterDeleteRes.status).toBe(404);
      expect(getAfterDeleteRes.body.error.code).toBe('NOT_FOUND');

      const listAfterDeleteRes = await request(app)
        .get('/api/v2/coach-portals/portals')
        .set('Authorization', memberAuth);
      expect(listAfterDeleteRes.status).toBe(200);
      expect(listAfterDeleteRes.body.portals).toHaveLength(0);
    });

    it('returns 429 when per-tenant rate limiter is exhausted', async () => {
      const { app } = createTestApp();
      const memberAuth = buildBearer(TENANT_A, ['member']);

      const firstRes = await request(app)
        .get('/api/v2/coach-portals/portals')
        .set('Authorization', memberAuth);
      expect(firstRes.status).toBe(200);

      await setCapacity('f05', 0);
      const secondRes = await request(app)
        .get('/api/v2/coach-portals/portals')
        .set('Authorization', memberAuth);
      expect(secondRes.status).toBe(429);
      expect(secondRes.body.error.code).toBe('RATE_LIMITED');
    });

    it('streams SSE events on GET /stream and reports tenant health on GET /healthz', async () => {
      const { app } = createTestApp();
      const coachAuth = buildBearer(TENANT_A, ['coach']);
      const memberAuth = buildBearer(TENANT_A, ['member']);

      await request(app)
        .post('/api/v2/coach-portals/portals')
        .set('Authorization', coachAuth)
        .send({
          portal_name: 'Mobility Track',
          client_email: 'mobility@example.com',
          coach_notes: 'Daily thoracic rotations.',
          scopes: ['workouts:read'],
        });

      const streamRes = await request(app)
        .get('/api/v2/coach-portals/stream')
        .set('Authorization', memberAuth);
      expect(streamRes.status).toBe(200);
      const cursorList = String(streamRes.text)
        .split('\n')
        .filter((line) => line.startsWith('id: '))
        .map((line) => line.slice(4));
      expect(cursorList.length).toBeGreaterThan(1);
      expect(streamRes.text).toContain('retry: 2000');
      expect(cursorList[0]).toMatch(/^[a-f0-9]{64}:1$/);
      const resume = (cursor: string) =>
        request(app)
          .get('/api/v2/coach-portals/stream')
          .set('Authorization', memberAuth)
          .set('Last-Event-ID', cursor);
      const rest = await resume(cursorList[0]).expect(200);
      expect(rest.text).not.toContain('id: ' + cursorList[0] + '\n');
      expect(rest.text).toContain('id: ' + cursorList[1] + '\n');
      await resume(cursorList[cursorList.length - 1]).expect(204);
      await resume('bad').expect(400);
      const replacement = await resume('0'.repeat(64) + ':1').expect(200);
      expect(replacement.text).toContain('id: ' + cursorList[0] + '\n');
      expect(streamRes.headers['content-type']).toContain('text/event-stream');
      expect(streamRes.text).toContain('event: portal.snapshot');
      expect(streamRes.text).toContain('event: portal.heartbeat');

      const healthRes = await request(app)
        .get('/api/v2/coach-portals/healthz')
        .set('Authorization', memberAuth);
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.status).toBe('ok');
      expect(healthRes.body.tenant_id).toBe(TENANT_A);
      expect(healthRes.body.circuit_open).toBe(false);
    });
  }
);
