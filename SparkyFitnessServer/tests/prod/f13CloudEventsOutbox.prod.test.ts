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
import { F13CloudEventsOutboxRepository } from '../../integrations/n8n/f13CloudEventsOutboxRepository.js';
import { createF13CloudEventsOutboxRouter } from '../../routes/v2/f13CloudEventsOutboxRoutes.js';

const TEST_SIGNING_SECRET = 'r14-f13-cloudevents-test-signing-secret-2026';

interface OutboxRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  payload_hash: string;
  event_type: string;
  event_source: string;
  event_subject: string;
  workflow_target: string;
  cloudevent_envelope: Record<string, unknown>;
  dispatch_status: string;
  attempt_count: number;
  last_error: string | null;
  dispatched_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockAuthDbExecutor(
  entries: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    async query(_sql: string, params?: unknown[]) {
      const keyHash = typeof params?.[0] === 'string' ? params[0] : '';
      const found = entries.get(keyHash);
      return { rows: found ? [found] : [] };
    },
  };
}

function createMockOutboxDbClientFactory(): {
  clientFactory: DbClientFactory;
  rows: OutboxRow[];
} {
  const rows: OutboxRow[] = [];

  const clientFactory: DbClientFactory = async (): Promise<DbClientLike> => ({
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized === 'BEGIN' ||
        normalized === 'COMMIT' ||
        normalized === 'ROLLBACK'
      ) {
        return { rows: [], rowCount: 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const idempotencyKey = String(params[1] ?? '');
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === idempotencyKey &&
            r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('INSERT INTO public.r14_f13_cloudevents_outbox')
      ) {
        const id = String(params[0] ?? '');
        const tenantId = String(params[1] ?? '');
        const idempotencyKey = String(params[2] ?? '');
        const duplicate = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.idempotency_key === idempotencyKey
        );
        if (duplicate) {
          return { rows: [], rowCount: 0 };
        }
        const nowIso = new Date().toISOString();
        const envelopeRaw = String(params[8] ?? '{}');
        const envelope = JSON.parse(envelopeRaw) as Record<string, unknown>;
        const inserted: OutboxRow = {
          id,
          tenant_id: tenantId,
          idempotency_key: idempotencyKey,
          payload_hash: String(params[3] ?? ''),
          event_type: String(params[4] ?? ''),
          event_source: String(params[5] ?? ''),
          event_subject: String(params[6] ?? ''),
          workflow_target: String(params[7] ?? 'n8n'),
          cloudevent_envelope: envelope,
          dispatch_status: 'pending',
          attempt_count: 0,
          last_error: null,
          dispatched_at: null,
          version: 1,
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        rows.push(inserted);
        return { rows: [{ ...inserted }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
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
        const tenantId = String(params[0] ?? '');
        const limit = Number(params[1] ?? 50);
        const matched = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f13_cloudevents_outbox') &&
        normalized.includes('AND version = $3')
      ) {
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
        const dispatchStatus = params[3];
        const attemptCount = params[4];
        const hasLastError = Boolean(params[5]);
        const lastError = params[6];
        const workflowTarget = params[7];
        const hasDispatchedAt = Boolean(params[8]);
        const dispatchedAt = params[9];

        if (typeof dispatchStatus === 'string') {
          target.dispatch_status = dispatchStatus;
        }
        if (typeof attemptCount === 'number') {
          target.attempt_count = attemptCount;
        }
        if (hasLastError) {
          target.last_error = typeof lastError === 'string' ? lastError : null;
        }
        if (typeof workflowTarget === 'string') {
          target.workflow_target = workflowTarget;
        }
        if (hasDispatchedAt) {
          target.dispatched_at =
            typeof dispatchedAt === 'string' ? dispatchedAt : null;
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f13_cloudevents_outbox') &&
        normalized.includes('deleted_at = NOW()')
      ) {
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
        target.updated_at = target.deleted_at;
        target.version += 1;
        return { rows: [{ id: target.id }], rowCount: 1 };
      }

      throw new Error(`Unhandled SQL in test harness: ${normalized}`);
    },
    release() {
      // No-op in mock client
    },
  });

  return { clientFactory, rows };
}

function buildTestHarness(options?: {
  maxTokens?: number;
  refillPerSec?: number;
}) {
  const apiKeyLookup = new Map<string, Record<string, unknown>>();
  const rawReadOnlyKey = 'sf_readonly_f13_key';
  const rawMemberKey = 'sf_member_f13_key';

  apiKeyLookup.set(sha256Hex(rawReadOnlyKey), {
    id: 'key-ro-1',
    reference_id: 'tenant-alpha',
    permissions: JSON.stringify({ readOnly: true }),
    enabled: true,
    expires_at: null,
  });
  apiKeyLookup.set(sha256Hex(rawMemberKey), {
    id: 'key-rw-1',
    reference_id: 'tenant-alpha',
    permissions: JSON.stringify({ roles: ['member'] }),
    enabled: true,
    expires_at: null,
  });

  const authDbExecutor = createMockAuthDbExecutor(apiKeyLookup);
  const { clientFactory } = createMockOutboxDbClientFactory();
  const repository = new F13CloudEventsOutboxRepository(clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens: options?.maxTokens ?? 50,
    refillPerSec: options?.refillPerSec ?? 10,
    failureThreshold: 3,
    windowMs: 30_000,
  });

  const router = createF13CloudEventsOutboxRouter({
    repository,
    resilience,
    authOptions: {
      dbExecutor: authDbExecutor,
      signingSecret: TEST_SIGNING_SECRET,
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/cloudevents-outbox', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge',
    router
  );

  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const memberToken = signHmacToken(
    {
      sub: 'tenant-alpha',
      tenantId: 'tenant-alpha',
      roles: ['member'],
      exp: futureExp,
    },
    TEST_SIGNING_SECRET
  );
  const viewerToken = signHmacToken(
    {
      sub: 'tenant-alpha',
      tenantId: 'tenant-alpha',
      roles: ['viewer'],
      exp: futureExp,
    },
    TEST_SIGNING_SECRET
  );
  const betaMemberToken = signHmacToken(
    {
      sub: 'tenant-beta',
      tenantId: 'tenant-beta',
      roles: ['member'],
      exp: futureExp,
    },
    TEST_SIGNING_SECRET
  );

  return {
    app,
    resilience,
    memberToken,
    viewerToken,
    betaMemberToken,
    rawReadOnlyKey,
    rawMemberKey,
  };
}

describe('R14-F13 CloudEvents & Durable Workflow Bridge (Production)', () => {
  it('returns 200 with Cache-Control: no-store on /healthz on both dedicated route prefixes', async () => {
    const { app } = buildTestHarness();

    const res1 = await request(app).get('/api/v2/cloudevents-outbox/healthz');
    expect(res1.status).toBe(200);
    expect(res1.headers['cache-control']).toBe('no-store');
    expect(res1.body.status).toBe('ok');
    expect(res1.body.cloudeventsSpecVersion).toBe('1.0');

    const res2 = await request(app).get(
      '/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge/healthz'
    );
    expect(res2.status).toBe(200);
    expect(res2.headers['cache-control']).toBe('no-store');
    expect(res2.body.service).toBe('r14-f13-cloudevents-outbox');
  });

  it('enforces 401 unauthenticated/spoofed headers and 403 insufficient role, read-only API key, or cross-tenant mismatch', async () => {
    const { app, memberToken, viewerToken, rawReadOnlyKey } =
      buildTestHarness();

    const unauth = await request(app).get('/api/v2/cloudevents-outbox/events');
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-actor-roles', 'owner');
    expect(spoofed.status).toBe(401);

    const viewerRes = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(viewerRes.status).toBe(403);

    const readOnlyWrite = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('x-api-key', rawReadOnlyKey)
      .send({
        eventType: 'com.sparkyfitness.workout.logged',
        eventSubject: 'workout/123',
        data: { calories: 420 },
      });
    expect(readOnlyWrite.status).toBe(403);

    const crossTenant = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('x-tenant-id', 'tenant-other');
    expect(crossTenant.status).toBe(403);
  });

  it('returns 400 on invalid POST and PATCH payloads', async () => {
    const { app, memberToken } = buildTestHarness();

    const badPost = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        eventType: '',
        eventSubject: 'workout/bad',
        data: 'not-an-object',
      });
    expect(badPost.status).toBe(400);
    expect(badPost.headers['cache-control']).toBe('no-store');

    const badPatch = await request(app)
      .patch('/api/v2/cloudevents-outbox/events/evt-1')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 0,
        dispatchStatus: 'invalid_status',
      });
    expect(badPatch.status).toBe(400);
  });

  it('enqueues CloudEvents 1.0 record (201) and replays idempotently (200) on duplicate Idempotency-Key', async () => {
    const { app, rawMemberKey } = buildTestHarness();

    const payload = {
      eventType: 'com.sparkyfitness.checkin.completed',
      eventSource: '/sparkyfitness/checkins',
      eventSubject: 'checkin/2026-12-19',
      workflowTarget: 'n8n-recovery-flow',
      data: { steps: 10450, sleepHours: 7.5 },
    };

    const first = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('x-api-key', rawMemberKey)
      .set('Idempotency-Key', 'idem-f13-001')
      .send(payload);

    expect(first.status).toBe(201);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.headers['idempotency-replayed']).toBe('false');
    expect(first.body.replayed).toBe(false);
    expect(first.body.cloudevent.specversion).toBe('1.0');
    expect(first.body.cloudevent.datacontenttype).toBe('application/json');
    expect(first.body.cloudevent.type).toBe(payload.eventType);
    expect(first.body.cloudevent.source).toBe(payload.eventSource);
    expect(first.body.cloudevent.subject).toBe(payload.eventSubject);
    expect(first.body.cloudevent.data).toEqual(payload.data);
    expect(first.body.item.version).toBe(1);
    expect(first.body.item.dispatchStatus).toBe('pending');

    const replay = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('x-api-key', rawMemberKey)
      .set('Idempotency-Key', 'idem-f13-001')
      .send(payload);

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.item.id).toBe(first.body.item.id);
    expect(replay.body.cloudevent.id).toBe(first.body.cloudevent.id);
  });

  it('enforces optimistic locking on PATCH (409 on stale version, 200 on matching version)', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('Idempotency-Key', 'idem-f13-patch')
      .send({
        eventType: 'com.sparkyfitness.goal.updated',
        eventSubject: 'goal/42',
        data: { targetKcal: 2300 },
      });
    expect(created.status).toBe(201);
    const eventId = String(created.body.item.id);

    const conflict = await request(app)
      .patch(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 99,
        dispatchStatus: 'dispatched',
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('VERSION_CONFLICT');
    expect(conflict.body.currentVersion).toBe(1);

    const updated = await request(app)
      .patch(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 1,
        dispatchStatus: 'delivered',
        attemptCount: 1,
        dispatchedAt: '2026-12-19T00:00:00.000Z',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);
    expect(updated.body.item.dispatchStatus).toBe('delivered');
    expect(updated.body.item.attemptCount).toBe(1);
  });

  it('soft-deletes record (200) and returns 404 on subsequent GET/PATCH/DELETE without resurrection', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`)
      .set('Idempotency-Key', 'idem-f13-delete')
      .send({
        eventType: 'com.sparkyfitness.session.closed',
        eventSubject: 'session/9',
        data: { durationMin: 45 },
      });
    expect(created.status).toBe(201);
    const eventId = String(created.body.item.id);

    const del1 = await request(app)
      .delete(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(del1.status).toBe(200);
    expect(del1.body.deleted).toBe(true);

    const getAfter = await request(app)
      .get(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        expected_version: 1,
        dispatchStatus: 'dispatched',
      });
    expect(patchAfter.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/cloudevents-outbox/events/${eventId}`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting and tenant-isolated degraded fallback', async () => {
    const { app, resilience, memberToken, betaMemberToken } = buildTestHarness({
      maxTokens: 2,
      refillPerSec: 0,
    });

    const ok1 = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(ok1.status).toBe(200);

    const ok2 = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(ok2.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(limited.status).toBe(429);
    expect(limited.headers['cache-control']).toBe('no-store');
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    // Separate tenant remains unaffected
    resilience.setTenantDegraded('tenant-beta', true);
    const betaDegraded = await request(app)
      .get('/api/v2/cloudevents-outbox/events')
      .set('Authorization', `Bearer ${betaMemberToken}`);
    expect(betaDegraded.status).toBe(200);
    expect(betaDegraded.body.degraded).toBe(true);
    expect(betaDegraded.body.items).toEqual([]);
  });

  it('streams CloudEvent and dispatch status over SSE on GET /events/:id/stream', async () => {
    const { app, memberToken } = buildTestHarness();

    const created = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge/events'
      )
      .set('Authorization', `Bearer ${memberToken}`)
      .set('Idempotency-Key', 'idem-f13-sse')
      .send({
        eventType: 'com.sparkyfitness.workflow.bridge.triggered',
        eventSubject: 'workflow/r03-bridge',
        data: { step: 'sync', priority: 'high' },
      });
    expect(created.status).toBe(201);
    const eventId = String(created.body.item.id);

    const streamRes = await request(app)
      .get(
        `/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge/events/${eventId}/stream`
      )
      .set('Authorization', `Bearer ${memberToken}`);

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.headers['cache-control']).toBe('no-store');
    expect(streamRes.text).toContain('event: cloudevent');
    expect(streamRes.text).toContain('event: dispatch_status');
    expect(streamRes.text).toContain('event: complete');
    expect(streamRes.text).toContain('"specversion":"1.0"');
  });
});
