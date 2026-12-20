import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  F22CrdtCoeditingRepository,
  type F22CrdtSnapshotRow,
  type F22CrdtSnapshotStatus,
} from '../../collab/crdt/f22CrdtCoeditingRepository.js';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
  computeHmacSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF22CrdtCoeditingRouter } from '../../routes/v2/f22CrdtCoeditingRoutes.js';

const TENANT_A = '00000000-0000-4000-8000-000000002201';
const TENANT_B = '00000000-0000-4000-8000-000000002202';
const SECRET =
  'f22-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f22_readonly_key_001';
const WRITE_KEY = 'sk_live_f22_write_key_002';

function makeBearer(tenantId: string): string {
  return `Bearer ${signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    SECRET
  )}`;
}

function createMockAuthDb(): AuthDbExecutor {
  const rowsByHash = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_KEY),
      {
        id: 'k-ro-f22',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'k-rw-f22',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);
  return {
    async query(_sql: string, params: unknown[] = []) {
      const found = rowsByHash.get(String(params[0] ?? ''));
      return { rows: found ? [found] : [] };
    },
  };
}

function createMockPg(options?: { failReads?: boolean }) {
  const rows: F22CrdtSnapshotRow[] = [];
  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        options?.failReads &&
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1') &&
        !normalized.includes('idempotency_key = $2')
      ) {
        throw new Error('Simulated PG connection failure');
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const match = rows.find(
          (r) =>
            r.tenant_id === String(params[0]) &&
            r.idempotency_key === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith(
          'INSERT INTO public.rj_sparky_fitness_collab_crdt_snapshots_f22'
        )
      ) {
        const now = new Date().toISOString();
        const row: F22CrdtSnapshotRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          document_key: String(params[2]),
          state_vector_json: JSON.parse(String(params[3])) as Record<
            string,
            unknown
          >,
          delta_payload_b64: String(params[4]),
          delta_hmac: String(params[5]),
          active_editors_count: Number(params[6]),
          propagation_p95_ms: Number(params[7]),
          status: String(params[8]) as F22CrdtSnapshotStatus,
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
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE id = $1')
      ) {
        const match = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('document_key = $2')
      ) {
        const matched = rows.filter(
          (r) =>
            r.tenant_id === String(params[0]) &&
            r.document_key === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1')
      ) {
        const matched = rows.filter(
          (r) => r.tenant_id === String(params[0]) && r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_collab_crdt_snapshots_f22'
        ) &&
        normalized.includes('version = $3')
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        if (!row) {
          return { rows: [], rowCount: 0 };
        }
        row.state_vector_json = JSON.parse(String(params[3])) as Record<
          string,
          unknown
        >;
        row.delta_payload_b64 = String(params[4]);
        row.delta_hmac = String(params[5]);
        row.active_editors_count = Number(params[6]);
        row.propagation_p95_ms = Number(params[7]);
        row.status = String(params[8]) as F22CrdtSnapshotStatus;
        row.payload_json = JSON.parse(String(params[9])) as Record<
          string,
          unknown
        >;
        row.audit_checksum = String(params[10]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          'UPDATE public.rj_sparky_fitness_collab_crdt_snapshots_f22'
        ) &&
        normalized.includes("status = 'deleted'")
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        if (!row) {
          return { rows: [], rowCount: 0 };
        }
        row.deleted_at = new Date().toISOString();
        row.status = 'deleted';
        return { rows: [{ id: row.id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {
      // no-op
    },
  };
  const clientFactory: DbClientFactory = async () => client;
  return { clientFactory, rows };
}

function buildTestApp(opts?: {
  maxTokens?: number;
  failureThreshold?: number;
  failReads?: boolean;
}) {
  const mockPg = createMockPg({ failReads: opts?.failReads });
  const resilience = new TenantResilienceController({
    maxTokens: opts?.maxTokens ?? 100,
    refillPerSec: 0,
    failureThreshold: opts?.failureThreshold ?? 5,
    windowMs: 30_000,
  });
  const app = express();
  app.use(express.json());
  const router = createF22CrdtCoeditingRouter({
    repository: new F22CrdtCoeditingRepository(mockPg.clientFactory, SECRET),
    resilience,
    authOptions: {
      signingSecret: SECRET,
      dbExecutor: createMockAuthDb(),
      requireWriteAccess: true,
    },
  });
  app.use('/api/v2/crdt-coediting', router);
  return { app, mockPg, resilience };
}

describe('R14-F22 CRDT Multiplayer Co-Editing & Presence — Production Backend', () => {
  it('enforces 401/403 auth guard and rejects spoofed tenant/role headers and read-only keys', async () => {
    const { app } = buildTestApp();

    expect(
      (
        await request(app)
          .get('/api/v2/crdt-coediting/snapshots')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/crdt-coediting/snapshots')
          .set('x-api-key', READONLY_KEY)
          .send({
            document_key: 'plan-1',
            delta_payload_b64: Buffer.from('delta').toString('base64'),
          })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/crdt-coediting/snapshots')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('rejects invalid payloads with Zod 400 validation errors', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/crdt-coediting/snapshots')
          .set('Authorization', auth)
          .send({ document_key: '', delta_payload_b64: '' })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .patch(`/api/v2/crdt-coediting/snapshots/${randomUUID()}`)
          .set('Authorization', auth)
          .send({ expected_version: 0, propagation_p95_ms: -5 })
      ).status
    ).toBe(400);
  });

  it('creates snapshot (201) with HMAC + audit checksum + CloudEvent, verifies incoming HMAC, and deduplicates Idempotency-Key', async () => {
    const { app, mockPg } = buildTestApp();
    const deltaB64 = Buffer.from('crdt-update-v1').toString('base64');
    const validHmac = computeHmacSha256Hex(deltaB64, SECRET);

    const invalidHmacRes = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f22-bad-hmac')
      .send({
        document_key: 'workout-plan-alpha',
        state_vector_json: { peerA: 1 },
        delta_payload_b64: deltaB64,
        delta_hmac: '0'.repeat(64),
        active_editors_count: 5,
        propagation_p95_ms: 18,
      });
    expect(invalidHmacRes.status).toBe(400);
    expect(invalidHmacRes.body.error.code).toBe('INVALID_DELTA_HMAC');

    const created = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f22-1')
      .send({
        document_key: 'workout-plan-alpha',
        state_vector_json: { peerA: 2, peerB: 1 },
        delta_payload_b64: deltaB64,
        delta_hmac: validHmac,
        active_editors_count: 12,
        propagation_p95_ms: 24,
        payload_json: { cursor_count: 12 },
      });
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.item.delta_hmac).toBe(validHmac);
    expect(created.body.item.audit_checksum).toHaveLength(64);
    expect(created.body.item.status).toBe('synced');
    expect(created.body.idempotent_replay).toBe(false);
    expect(created.body.event.specversion).toBe('1.0');

    const replay = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f22-1')
      .send({
        document_key: 'workout-plan-alpha',
        state_vector_json: { peerA: 2, peerB: 1 },
        delta_payload_b64: deltaB64,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(replay.body.item.id).toBe(created.body.item.id);
    expect(mockPg.rows).toHaveLength(1);
  });

  it('lists and fetches snapshots with strict tenant isolation', async () => {
    const { app } = buildTestApp();
    const authA = makeBearer(TENANT_A);
    const authB = makeBearer(TENANT_B);

    const created = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'idem-f22-list-1')
      .send({
        document_key: 'doc-shared-name',
        state_vector_json: { a: 1 },
        delta_payload_b64: Buffer.from('a-delta').toString('base64'),
        active_editors_count: 3,
        propagation_p95_ms: 15,
      });
    const id = String(created.body.item.id);

    const listA = await request(app)
      .get('/api/v2/crdt-coediting/snapshots?document_key=doc-shared-name')
      .set('Authorization', authA);
    expect(listA.status).toBe(200);
    expect(listA.body.count).toBe(1);

    const getA = await request(app)
      .get(`/api/v2/crdt-coediting/snapshots/${id}`)
      .set('Authorization', authA);
    expect(getA.status).toBe(200);
    expect(getA.body.item.id).toBe(id);

    const listB = await request(app)
      .get('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', authB);
    expect(listB.status).toBe(200);
    expect(listB.body.count).toBe(0);

    expect(
      (
        await request(app)
          .get(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', authB)
      ).status
    ).toBe(404);
  });

  it('merges state_vector_json monotonically on PATCH, evaluates SLA thresholds, and returns 409 on version conflict', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth)
      .send({
        document_key: 'doc-sla',
        state_vector_json: { peerA: 5, peerB: 3 },
        delta_payload_b64: Buffer.from('d1').toString('base64'),
        active_editors_count: 10,
        propagation_p95_ms: 25,
      });
    const id = String(created.body.item.id);
    expect(created.body.item.status).toBe('synced');

    expect(
      (
        await request(app)
          .patch(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 9, propagation_p95_ms: 30 })
      ).status
    ).toBe(409);

    const converging = await request(app)
      .patch(`/api/v2/crdt-coediting/snapshots/${id}`)
      .set('Authorization', auth)
      .send({
        expected_version: 1,
        state_vector_json: { peerA: 2, peerB: 7, peerC: 1 },
        propagation_p95_ms: 45,
      });
    expect(converging.status).toBe(200);
    expect(converging.body.item.version).toBe(2);
    expect(converging.body.item.status).toBe('converging');
    expect(converging.body.item.state_vector_json).toEqual({
      peerA: 5,
      peerB: 7,
      peerC: 1,
    });

    const degraded = await request(app)
      .patch(`/api/v2/crdt-coediting/snapshots/${id}`)
      .set('Authorization', auth)
      .send({
        expected_version: 2,
        active_editors_count: 26,
        propagation_p95_ms: 30,
      });
    expect(degraded.status).toBe(200);
    expect(degraded.body.item.version).toBe(3);
    expect(degraded.body.item.status).toBe('degraded');
  });

  it('soft-deletes snapshots (200) and prevents resurrection on GET/PATCH/DELETE (404)', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth)
      .send({
        document_key: 'doc-delete',
        state_vector_json: { peerA: 1 },
        delta_payload_b64: Buffer.from('d-del').toString('base64'),
      });
    const id = String(created.body.item.id);

    expect(
      (
        await request(app)
          .delete(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .get(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .patch(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 1, active_editors_count: 2 })
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .delete(`/api/v2/crdt-coediting/snapshots/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('streams SSE events on /snapshots/:id/stream and returns 404 for missing snapshot', async () => {
    const { app } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    const created = await request(app)
      .post('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth)
      .send({
        document_key: 'doc-stream',
        state_vector_json: { peerA: 4 },
        delta_payload_b64: Buffer.from('d-sse').toString('base64'),
        active_editors_count: 8,
        propagation_p95_ms: 21,
      });
    const id = String(created.body.item.id);

    const sse = await request(app)
      .get(`/api/v2/crdt-coediting/snapshots/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.headers['cache-control']).toBe('no-store');
    expect(sse.text).toContain('event: crdt.snapshot');
    expect(sse.text).toContain('event: crdt.presence');
    expect(sse.text).toContain('event: crdt.done');

    expect(
      (
        await request(app)
          .get(`/api/v2/crdt-coediting/snapshots/${randomUUID()}/stream`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('enforces 429 rate limiting, 503 circuit breaker with degraded fallback, and exposes /healthz SLA', async () => {
    const rateApp = buildTestApp({ maxTokens: 1 }).app;
    const health = await request(rateApp).get('/api/v2/crdt-coediting/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F22');
    expect(health.body.sla).toEqual({
      max_propagation_p95_ms: 40,
      max_active_editors: 25,
    });

    const auth = makeBearer(TENANT_A);
    expect(
      (
        await request(rateApp)
          .get('/api/v2/crdt-coediting/snapshots')
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(rateApp)
          .get('/api/v2/crdt-coediting/snapshots')
          .set('Authorization', auth)
      ).status
    ).toBe(429);

    const failing = buildTestApp({ failureThreshold: 2, failReads: true });
    const firstFail = await request(failing.app)
      .get('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth);
    expect(firstFail.status).toBe(200);
    expect(firstFail.body.degraded_fallback_used).toBe(true);
    expect(firstFail.body.status).toBe('degraded');

    const tripped = await request(failing.app)
      .get('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth);
    expect(tripped.status).toBe(503);
    expect(tripped.body.error.code).toBe('CIRCUIT_OPEN');

    const blocked = await request(failing.app)
      .get('/api/v2/crdt-coediting/snapshots')
      .set('Authorization', auth);
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe('CIRCUIT_OPEN');
  });
});
