import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  computeSha256Hex,
  decryptAes256Gcm,
  TenantResilienceController,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import { F05CoachPortalRepository } from '../../core/coach-client/f05CoachPortalRepository.js';
import {
  signHmacToken,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import { createF05CoachPortalRouter } from '../../routes/v2/f05CoachPortalRoutes.js';

interface RecordedSqlEntry {
  sql: string;
  params: unknown[];
}

interface StoredPortalRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  coach_actor_id: string;
  portal_name: string;
  client_email_hash: string;
  coach_notes_ciphertext: string;
  coach_notes_iv: string;
  coach_notes_auth_tag: string;
  grant_signature: string;
  scopes: string[];
  idempotency_key: string | null;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface StoredPolicyRow {
  id: string;
  portal_id: string;
  tenant_id: string;
  scope: string;
  effect: string;
}

function createStatefulMockDb() {
  const portals: StoredPortalRow[] = [];
  const policies: StoredPolicyRow[] = [];
  const recordedSql: RecordedSqlEntry[] = [];

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedSql.push({ sql: normalized, params: [...params] });

      if (
        normalized.startsWith('INSERT INTO public.r14_f05_coach_client_portals')
      ) {
        const now = new Date().toISOString();
        const row: StoredPortalRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          coach_actor_id: String(params[2]),
          portal_name: String(params[3]),
          client_email_hash: String(params[4]),
          coach_notes_ciphertext: String(params[5]),
          coach_notes_iv: String(params[6]),
          coach_notes_auth_tag: String(params[7]),
          grant_signature: String(params[8]),
          scopes: JSON.parse(String(params[9])) as string[],
          idempotency_key: params[10] === null ? null : String(params[10]),
          status: 'active',
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        portals.push(row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (normalized.startsWith('INSERT INTO public.r14_f05_portal_policies')) {
        policies.push({
          id: String(params[0]),
          portal_id: String(params[1]),
          tenant_id: String(params[2]),
          scope: String(params[3]),
          effect: 'allow',
        });
        return { rows: [], rowCount: 1 };
      }

      if (normalized.startsWith('DELETE FROM public.r14_f05_portal_policies')) {
        const tenantId = String(params[0]);
        const portalId = String(params[1]);
        let removed = 0;
        for (let i = policies.length - 1; i >= 0; i -= 1) {
          if (
            policies[i]?.tenant_id === tenantId &&
            policies[i]?.portal_id === portalId
          ) {
            policies.splice(i, 1);
            removed += 1;
          }
        }
        return { rows: [], rowCount: removed };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('FROM public.r14_f05_coach_client_portals')
      ) {
        const tenantId = String(params[0]);
        if (normalized.includes('AND idempotency_key = $2')) {
          const key = String(params[1]);
          const found = portals.find(
            (p) =>
              p.tenant_id === tenantId &&
              p.idempotency_key === key &&
              p.deleted_at === null
          );
          return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
        }
        if (normalized.includes('AND id = $2')) {
          const portalId = String(params[1]);
          const found = portals.find(
            (p) =>
              p.tenant_id === tenantId &&
              p.id === portalId &&
              p.deleted_at === null
          );
          return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
        }
        const active = portals.filter(
          (p) => p.tenant_id === tenantId && p.deleted_at === null
        );
        return {
          rows: active.map((p) => ({ ...p })),
          rowCount: active.length,
        };
      }

      if (normalized.startsWith('UPDATE public.r14_f05_coach_client_portals')) {
        const tenantId = String(params[0]);
        const portalId = String(params[1]);

        if (normalized.includes("SET status = 'deleted'")) {
          const target = portals.find(
            (p) =>
              p.tenant_id === tenantId &&
              p.id === portalId &&
              p.deleted_at === null
          );
          if (!target) {
            return { rows: [], rowCount: 0 };
          }
          target.status = 'deleted';
          target.deleted_at = new Date().toISOString();
          target.updated_at = target.deleted_at;
          target.version += 1;
          return { rows: [{ id: target.id }], rowCount: 1 };
        }

        const expectedVersion = Number(params[2]);
        const target = portals.find(
          (p) =>
            p.tenant_id === tenantId &&
            p.id === portalId &&
            p.version === expectedVersion &&
            p.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }

        const setMatch = /SET (.+) WHERE/.exec(normalized);
        if (setMatch && setMatch[1]) {
          const assignments = setMatch[1].split(',').map((part) => part.trim());
          for (const assignment of assignments) {
            const colMatch = /^([a-z_]+) = \$(\d+)/.exec(assignment);
            if (!colMatch) {
              continue;
            }
            const col = colMatch[1];
            const idx = Number(colMatch[2]) - 1;
            const value = params[idx];
            if (col === 'scopes') {
              target.scopes = JSON.parse(String(value)) as string[];
            } else if (col) {
              target[col] = value;
            }
          }
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock DB: ${normalized}`);
    },
    release(): void {
      // no-op for mock client
    },
  };

  return {
    portals,
    policies,
    recordedSql,
    clientFactory: async (_tenantId: string): Promise<DbClientLike> => client,
  };
}

const TEST_SIGNING_SECRET = 'r14-f05-test-signing-secret-32chars-min';
const TENANT_COACH = 'tenant-coach-101';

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

function createTestApp(resilience?: TenantResilienceController) {
  const db = createStatefulMockDb();
  const repository = new F05CoachPortalRepository(db.clientFactory);
  const router = createF05CoachPortalRouter({
    repository,
    signingSecret: TEST_SIGNING_SECRET,
    resilience,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v2/r14/f05', router);
  return { app, db };
}

describe('R14-F05 Coach-Client Training Portals — Production Backend', () => {
  it('returns 401 when credentials are missing or spoofed role headers are supplied', async () => {
    const { app } = createTestApp();

    const missingRes = await request(app).get('/api/v2/r14/f05/portals');
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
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
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['member']))
      .send(payload);
    expect(memberRes.status).toBe(403);
    expect(memberRes.body.error.code).toBe('FORBIDDEN_ROLE');

    const viewerRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['viewer']))
      .send(payload);
    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.error.code).toBe('FORBIDDEN_ROLE');

    const mismatchRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
      .set('x-tenant-id', 'other-tenant-999')
      .send(payload);
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error.code).toBe('TENANT_HEADER_MISMATCH');
  });

  it('returns 400 for invalid email or malformed payload', async () => {
    const { app } = createTestApp();

    const invalidEmailRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
      .send({
        portal_name: 'Marathon Prep',
        client_email: 'not-an-email',
        coach_notes: 'Build aerobic base.',
        scopes: ['workouts:read'],
      });
    expect(invalidEmailRes.status).toBe(400);
    expect(invalidEmailRes.body.error.code).toBe('VALIDATION_ERROR');

    const emptyScopesRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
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
    const { app, db } = createTestApp();
    const plaintextEmail = 'Athlete.Jane@Example.com';
    const plaintextNotes = 'Confidential knee rehab progression — week 3.';

    const createRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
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

    expect(db.portals).toHaveLength(1);
    expect(db.policies).toHaveLength(2);

    const replayRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', buildBearer(TENANT_COACH, ['coach']))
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
    expect(db.portals).toHaveLength(1);
  });

  it('enforces optimistic locking with 409 VERSION_CONFLICT on stale expected_version', async () => {
    const { app } = createTestApp();
    const coachAuth = buildBearer(TENANT_COACH, ['coach']);

    const createRes = await request(app)
      .post('/api/v2/r14/f05/portals')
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
      .patch(`/api/v2/r14/f05/portals/${portalId}`)
      .set('Authorization', coachAuth)
      .send({
        portal_name: 'Powerlifting Peak v2',
        expected_version: 1,
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.portal.version).toBe(2);

    const conflictRes = await request(app)
      .patch(`/api/v2/r14/f05/portals/${portalId}`)
      .set('Authorization', coachAuth)
      .send({
        portal_name: 'Stale Write Attempt',
        expected_version: 1,
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('executes cascading delete of policies and prevents portal resurrection on subsequent GET', async () => {
    const { app, db } = createTestApp();
    const coachAuth = buildBearer(TENANT_COACH, ['coach']);
    const memberAuth = buildBearer(TENANT_COACH, ['member']);

    const createRes = await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', coachAuth)
      .send({
        portal_name: 'Triathlon Base',
        client_email: 'tri@example.com',
        coach_notes: 'Zone 2 bike + swim drills.',
        scopes: ['workouts:read', 'sleep:read'],
      });
    expect(createRes.status).toBe(201);
    const portalId = String(createRes.body.portal.id);
    expect(db.policies).toHaveLength(2);

    const deleteRes = await request(app)
      .delete(`/api/v2/r14/f05/portals/${portalId}`)
      .set('Authorization', coachAuth);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);
    expect(db.policies).toHaveLength(0);

    const hasCascadePolicyDeleteSql = db.recordedSql.some((entry) =>
      entry.sql.includes('DELETE FROM public.r14_f05_portal_policies')
    );
    expect(hasCascadePolicyDeleteSql).toBe(true);

    const getAfterDeleteRes = await request(app)
      .get(`/api/v2/r14/f05/portals/${portalId}`)
      .set('Authorization', memberAuth);
    expect(getAfterDeleteRes.status).toBe(404);
    expect(getAfterDeleteRes.body.error.code).toBe('NOT_FOUND');

    const listAfterDeleteRes = await request(app)
      .get('/api/v2/r14/f05/portals')
      .set('Authorization', memberAuth);
    expect(listAfterDeleteRes.status).toBe(200);
    expect(listAfterDeleteRes.body.portals).toHaveLength(0);
  });

  it('returns 429 when per-tenant rate limiter is exhausted', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 1,
      refillPerSec: 0,
    });
    const { app } = createTestApp(tightResilience);
    const memberAuth = buildBearer(TENANT_COACH, ['member']);

    const firstRes = await request(app)
      .get('/api/v2/r14/f05/portals')
      .set('Authorization', memberAuth);
    expect(firstRes.status).toBe(200);

    const secondRes = await request(app)
      .get('/api/v2/r14/f05/portals')
      .set('Authorization', memberAuth);
    expect(secondRes.status).toBe(429);
    expect(secondRes.body.error.code).toBe('RATE_LIMITED');
  });

  it('streams SSE events on GET /stream and reports tenant health on GET /healthz', async () => {
    const { app } = createTestApp();
    const coachAuth = buildBearer(TENANT_COACH, ['coach']);
    const memberAuth = buildBearer(TENANT_COACH, ['member']);

    await request(app)
      .post('/api/v2/r14/f05/portals')
      .set('Authorization', coachAuth)
      .send({
        portal_name: 'Mobility Track',
        client_email: 'mobility@example.com',
        coach_notes: 'Daily thoracic rotations.',
        scopes: ['workouts:read'],
      });

    const streamRes = await request(app)
      .get('/api/v2/r14/f05/stream')
      .set('Authorization', memberAuth);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.text).toContain('event: portal.snapshot');
    expect(streamRes.text).toContain('event: portal.heartbeat');

    const healthRes = await request(app)
      .get('/api/v2/r14/f05/healthz')
      .set('Authorization', memberAuth);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.body.tenant_id).toBe(TENANT_COACH);
    expect(healthRes.body.circuit_open).toBe(false);
  });
});
