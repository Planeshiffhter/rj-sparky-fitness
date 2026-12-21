import express, { type Express } from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import {
  F14_CLOUD_EVENT_TYPE,
  createF14HybridSearchRouter,
} from '../../routes/v2/f14HybridSearchRoutes.js';
import { fuseHybridRrf } from '../../search/meili/f14HybridSearchRepository.js';

const TEST_SIGNING_SECRET = 'r14-f14-prod-test-signing-secret-2026';

function createMockAuthExecutor(): {
  executor: AuthDbExecutor;
  readWriteKey: string;
  readOnlyKey: string;
} {
  const readWriteKey = 'sfk_live_f14_rw_tenant_alpha_key';
  const readOnlyKey = 'sfk_live_f14_ro_tenant_alpha_key';

  const keyStore = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(readWriteKey),
      {
        id: 'key-rw-1',
        reference_id: 'tenant-alpha',
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(readOnlyKey),
      {
        id: 'key-ro-1',
        reference_id: 'tenant-alpha',
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);

  const executor: AuthDbExecutor = {
    query: async (_sql: string, params?: unknown[]) => {
      const hash = typeof params?.[0] === 'string' ? params[0] : '';
      const row = keyStore.get(hash);
      return { rows: row ? [row] : [] };
    },
  };

  return { executor, readWriteKey, readOnlyKey };
}

function createFakePgClientFactory(): {
  clientFactory: (tenantId: string) => Promise<DbClientLike>;
  rowsById: Map<string, Record<string, unknown>>;
} {
  const rowsById = new Map<string, Record<string, unknown>>();

  const clientFactory = async (): Promise<DbClientLike> => ({
    query: async (
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResultLike> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const idemKey = String(params[1] ?? '');
        for (const row of rowsById.values()) {
          if (
            row.tenant_id === tenantId &&
            row.idempotency_key === idemKey &&
            row.deleted_at === null
          ) {
            return { rows: [{ ...row }], rowCount: 1 };
          }
        }
        return { rows: [], rowCount: 0 };
      }

      if (
        normalized.startsWith(
          'INSERT INTO public.r14_f14_search_sync_checkpoints'
        )
      ) {
        const now = new Date().toISOString();
        const row: Record<string, unknown> = {
          id: String(params[0] ?? ''),
          tenant_id: String(params[1] ?? ''),
          index_name: String(params[2] ?? ''),
          collection_namespace: String(params[3] ?? 'default'),
          status: String(params[4] ?? 'pending'),
          bm25_weight: Number(params[5] ?? 0.5),
          vector_weight: Number(params[6] ?? 0.5),
          last_synced_cursor: String(params[7] ?? ''),
          documents_indexed: Number(params[8] ?? 0),
          vector_dimensions: Number(params[9] ?? 768),
          idempotency_key: String(params[10] ?? ''),
          payload_hash: String(params[11] ?? ''),
          metadata:
            typeof params[12] === 'string'
              ? (JSON.parse(params[12]) as Record<string, unknown>)
              : {},
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rowsById.set(String(row.id), row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const row = rowsById.get(id);
        if (row && row.tenant_id === tenantId && row.deleted_at === null) {
          return { rows: [{ ...row }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0] ?? '');
        const limit = Number(params[1] ?? 50);
        const matched = [...rowsById.values()]
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .sort((a, b) =>
            String(b.created_at).localeCompare(String(a.created_at))
          )
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith(
          'UPDATE public.r14_f14_search_sync_checkpoints'
        ) &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const expectedVersion = Number(params[2] ?? 0);
        const existing = rowsById.get(id);
        if (
          !existing ||
          existing.tenant_id !== tenantId ||
          existing.deleted_at !== null ||
          Number(existing.version) !== expectedVersion
        ) {
          return { rows: [], rowCount: 0 };
        }
        const updated: Record<string, unknown> = {
          ...existing,
          status: params[3] !== null ? params[3] : existing.status,
          bm25_weight:
            params[4] !== null ? Number(params[4]) : existing.bm25_weight,
          vector_weight:
            params[5] !== null ? Number(params[5]) : existing.vector_weight,
          last_synced_cursor:
            params[6] !== null
              ? String(params[6])
              : existing.last_synced_cursor,
          documents_indexed:
            params[7] !== null ? Number(params[7]) : existing.documents_indexed,
          vector_dimensions:
            params[8] !== null ? Number(params[8]) : existing.vector_dimensions,
          metadata:
            typeof params[9] === 'string'
              ? (JSON.parse(params[9]) as Record<string, unknown>)
              : existing.metadata,
          version: Number(existing.version) + 1,
          updated_at: new Date().toISOString(),
        };
        rowsById.set(id, updated);
        return { rows: [{ ...updated }], rowCount: 1 };
      }

      if (
        normalized.startsWith(
          'UPDATE public.r14_f14_search_sync_checkpoints'
        ) &&
        normalized.includes('deleted_at = NOW()')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const existing = rowsById.get(id);
        if (
          !existing ||
          existing.tenant_id !== tenantId ||
          existing.deleted_at !== null
        ) {
          return { rows: [], rowCount: 0 };
        }
        const deletedRow: Record<string, unknown> = {
          ...existing,
          deleted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          version: Number(existing.version) + 1,
        };
        rowsById.set(id, deletedRow);
        return { rows: [{ id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  });

  return { clientFactory, rowsById };
}

function makeToken(
  tenantId: string,
  roles: ProdRole[] = ['member'],
  sub: string = tenantId
): string {
  return signHmacToken(
    {
      sub,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

function buildTestApp(resilience?: TenantResilienceController): {
  app: Express;
  readWriteKey: string;
  readOnlyKey: string;
  resilience: TenantResilienceController;
} {
  const { executor, readWriteKey, readOnlyKey } = createMockAuthExecutor();
  const { clientFactory } = createFakePgClientFactory();
  const controller =
    resilience ??
    new TenantResilienceController({
      maxTokens: 100,
      refillPerSec: 100,
      failureThreshold: 5,
      windowMs: 30_000,
    });

  const router = createF14HybridSearchRouter({
    clientFactory,
    resilience: controller,
    authOptions: {
      dbExecutor: executor,
      signingSecret: TEST_SIGNING_SECRET,
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/hybrid-search', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r24-hybrid-lexical-vector-search-adapter',
    router
  );

  return { app, readWriteKey, readOnlyKey, resilience: controller };
}

describe('R14-F14 R24 Hybrid Lexical-Vector Search Adapter (prod)', () => {
  it('serves /healthz with Cache-Control: no-store on both mounted route prefixes', async () => {
    const { app } = buildTestApp();

    const resA = await request(app).get('/api/v2/hybrid-search/healthz');
    expect(resA.status).toBe(200);
    expect(resA.headers['cache-control']).toBe('no-store');
    expect(resA.body.status).toBe('ok');
    expect(resA.body.feature).toBe('R14-F14');

    const resB = await request(app).get(
      '/api/v2/rj_sparky_fitness/r24-hybrid-lexical-vector-search-adapter/healthz'
    );
    expect(resB.status).toBe(200);
    expect(resB.headers['cache-control']).toBe('no-store');
    expect(resB.body.service).toBe('r24-hybrid-lexical-vector-search-adapter');
  });

  it('enforces 401 unauthenticated and 403 forbidden/RBAC/tenant checks', async () => {
    const { app, readOnlyKey, readWriteKey } = buildTestApp();

    const noAuthRes = await request(app).get(
      '/api/v2/hybrid-search/checkpoints'
    );
    expect(noAuthRes.status).toBe(401);
    expect(noAuthRes.headers['cache-control']).toBe('no-store');

    const spoofHeaderRes = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${makeToken('tenant-alpha', ['admin'])}`)
      .set('x-actor-roles', 'owner');
    expect(spoofHeaderRes.status).toBe(401);

    const viewerRes = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${makeToken('tenant-alpha', ['viewer'])}`);
    expect(viewerRes.status).toBe(403);

    const tenantMismatchRes = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${makeToken('tenant-alpha', ['member'])}`)
      .set('x-tenant-id', 'tenant-beta');
    expect(tenantMismatchRes.status).toBe(403);

    const readOnlyWriteRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('x-api-key', readOnlyKey)
      .send({ index_name: 'workouts' });
    expect(readOnlyWriteRes.status).toBe(403);

    const validKeyReadRes = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('x-api-key', readWriteKey);
    expect(validKeyReadRes.status).toBe(200);
    expect(validKeyReadRes.body.count).toBe(0);
  });

  it('returns 400 for invalid checkpoint, fusion, and patch payloads', async () => {
    const { app } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);

    const badCreate = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .send({ index_name: '', bm25_weight: 0, vector_weight: 0 });
    expect(badCreate.status).toBe(400);

    const badFuse = await request(app)
      .post('/api/v2/hybrid-search/fuse')
      .set('Authorization', `Bearer ${token}`)
      .send({
        bm25_ranks: [{ docId: 'doc-1', rank: 0 }],
        vector_ranks: [],
      });
    expect(badFuse.status).toBe(400);

    const badPatch = await request(app)
      .patch('/api/v2/hybrid-search/checkpoints/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'synced' });
    expect(badPatch.status).toBe(400);
  });

  it('creates checkpoint (201), replays idempotently (200), and rejects conflicting replay (409)', async () => {
    const { app } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);
    const payload = {
      index_name: 'workouts_hybrid_idx',
      collection_namespace: 'fitness_v2',
      status: 'syncing',
      bm25_weight: 0.4,
      vector_weight: 0.6,
      last_synced_cursor: 'cursor-001',
      documents_indexed: 250,
      vector_dimensions: 768,
      metadata: { engine: 'meilisearch+pgvector' },
    };

    const createRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-001')
      .send(payload);

    expect(createRes.status).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.body.replayed).toBe(false);
    expect(createRes.body.data.indexName).toBe('workouts_hybrid_idx');
    expect(createRes.body.data.version).toBe(1);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(F14_CLOUD_EVENT_TYPE);

    const replayRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-001')
      .send(payload);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.data.id).toBe(createRes.body.data.id);

    const conflictRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-001')
      .send({ ...payload, documents_indexed: 999 });

    expect(conflictRes.status).toBe(409);
  });

  it('computes deterministic weighted RRF fusion via POST /fuse and helper', async () => {
    const direct = fuseHybridRrf(
      [
        { docId: 'doc-a', rank: 1 },
        { docId: 'doc-b', rank: 2 },
      ],
      [
        { docId: 'doc-b', rank: 1 },
        { docId: 'doc-c', rank: 2 },
      ],
      0.3,
      0.7,
      60
    );
    expect(direct[0]?.docId).toBe('doc-b');
    expect(direct[0]?.bm25Rank).toBe(2);
    expect(direct[0]?.vectorRank).toBe(1);

    const { app, resilience } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);

    const fuseRes = await request(app)
      .post('/api/v2/hybrid-search/fuse')
      .set('Authorization', `Bearer ${token}`)
      .send({
        bm25_ranks: [
          { docId: 'doc-a', rank: 1, metadata: { title: 'Hiit' } },
          { docId: 'doc-b', rank: 2, metadata: { title: 'Tempo Run' } },
        ],
        vector_ranks: [
          { docId: 'doc-b', rank: 1 },
          { docId: 'doc-c', rank: 2 },
        ],
        bm25_weight: 0.3,
        vector_weight: 0.7,
        rrf_k: 60,
      });

    expect(fuseRes.status).toBe(200);
    expect(fuseRes.body.fallbackMode).toBe('hybrid_rrf');
    expect(fuseRes.body.data[0].docId).toBe('doc-b');
    expect(fuseRes.body.data[0].rrfScore).toBe(direct[0]?.rrfScore);

    resilience.setTenantDegraded('tenant-alpha', true);
    const degradedFuseRes = await request(app)
      .post('/api/v2/hybrid-search/fuse')
      .set('Authorization', `Bearer ${token}`)
      .send({
        bm25_ranks: [
          { docId: 'doc-a', rank: 1 },
          { docId: 'doc-b', rank: 2 },
        ],
        vector_ranks: [{ docId: 'doc-b', rank: 1 }],
        bm25_weight: 0.3,
        vector_weight: 0.7,
      });

    expect(degradedFuseRes.status).toBe(200);
    expect(degradedFuseRes.body.degraded).toBe(true);
    expect(degradedFuseRes.body.fallbackMode).toBe('lexical_only');
    expect(degradedFuseRes.body.data[0].docId).toBe('doc-a');
  });

  it('enforces PATCH optimistic locking (409 on stale version, 200 on matching version)', async () => {
    const { app } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);

    const createRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-patch')
      .send({ index_name: 'exercises_idx', documents_indexed: 10 });
    expect(createRes.status).toBe(201);
    const checkpointId = String(createRes.body.data.id);

    const conflictRes = await request(app)
      .patch(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expected_version: 99, status: 'synced' });
    expect(conflictRes.status).toBe(409);

    const okRes = await request(app)
      .patch(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 1,
        status: 'synced',
        documents_indexed: 42,
        last_synced_cursor: 'cursor-042',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.version).toBe(2);
    expect(okRes.body.data.status).toBe('synced');
    expect(okRes.body.data.documentsIndexed).toBe(42);
    expect(okRes.body.event.type).toBe(F14_CLOUD_EVENT_TYPE);
  });

  it('soft-deletes checkpoints and prevents resurrection with 404', async () => {
    const { app } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);

    const createRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-del')
      .send({ index_name: 'foods_idx' });
    const checkpointId = String(createRes.body.data.id);

    const delRes = await request(app)
      .delete(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    expect(delRes.body.event.type).toBe(F14_CLOUD_EVENT_TYPE);

    const getAfterDel = await request(app)
      .get(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfterDel.status).toBe(404);

    const patchAfterDel = await request(app)
      .patch(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expected_version: 2, status: 'synced' });
    expect(patchAfterDel.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/hybrid-search/checkpoints/${checkpointId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting without impacting other tenants', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
      failureThreshold: 5,
      windowMs: 30_000,
    });
    const { app } = buildTestApp(tightResilience);
    const alphaToken = makeToken('tenant-alpha', ['member']);
    const betaToken = makeToken('tenant-beta', ['member']);

    const r1 = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${alphaToken}`);
    const r2 = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${alphaToken}`);
    const r3 = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${alphaToken}`);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers['cache-control']).toBe('no-store');

    const betaRes = await request(app)
      .get('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${betaToken}`);
    expect(betaRes.status).toBe(200);
  });

  it('streams checkpoint snapshot and CloudEvent over SSE', async () => {
    const { app } = buildTestApp();
    const token = makeToken('tenant-alpha', ['member']);

    const createRes = await request(app)
      .post('/api/v2/hybrid-search/checkpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f14-sse')
      .send({ index_name: 'stream_idx', documents_indexed: 77 });
    const checkpointId = String(createRes.body.data.id);

    const sseRes = await request(app)
      .get(`/api/v2/hybrid-search/checkpoints/${checkpointId}/stream`)
      .set('Authorization', `Bearer ${token}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: checkpoint.snapshot');
    expect(sseRes.text).toContain('event: cloudevent');
    expect(sseRes.text).toContain(F14_CLOUD_EVENT_TYPE);
    expect(sseRes.text).toContain('event: stream.complete');
  });
});
