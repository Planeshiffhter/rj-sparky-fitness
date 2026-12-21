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
  type AuthQueryResult,
} from '../../middleware/prodAuthGuard.js';
import { F17StoragePartitionRepository } from '../../db/storage/f17StoragePartitionRepository.js';
import { createF17StoragePartitionRouter } from '../../routes/v2/f17StoragePartitionRoutes.js';

const TEST_SIGNING_SECRET = 'test-r14-f17-signing-secret-32chars!';
const TENANT_A = 'tenant-alpha-1001';
const TENANT_B = 'tenant-beta-2002';

interface StoredPartitionRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  partition_key: string;
  storage_backend: string;
  table_or_bucket: string;
  tenant_hash_bucket: number;
  range_start: string;
  range_end: string;
  backup_policy: string;
  backup_status: string;
  last_backup_checksum: string | null;
  last_backup_at: string | null;
  idempotency_key: string | null;
  payload_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockPgClientFactory(): {
  clientFactory: DbClientFactory;
  rows: Map<string, StoredPartitionRow>;
} {
  const rows = new Map<string, StoredPartitionRow>();

  const clientFactory: DbClientFactory = async (): Promise<DbClientLike> => ({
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
        const match = Array.from(rows.values()).find(
          (row) =>
            row.tenant_id === tenantId &&
            row.idempotency_key === idemKey &&
            row.deleted_at === null
        );
        return { rows: match ? [match] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith(
          'INSERT INTO public.r14_f17_storage_partition_catalog'
        )
      ) {
        const now = new Date().toISOString();
        const record: StoredPartitionRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          partition_key: String(params[2]),
          storage_backend: String(params[3]),
          table_or_bucket: String(params[4]),
          tenant_hash_bucket: Number(params[5]),
          range_start: String(params[6]),
          range_end: String(params[7]),
          backup_policy: String(params[8]),
          backup_status: String(params[9]),
          last_backup_checksum: null,
          last_backup_at: null,
          idempotency_key: params[10] ? String(params[10]) : null,
          payload_hash: String(params[11]),
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.set(record.id, record);
        return { rows: [record], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const found = rows.get(id);
        if (
          found &&
          found.tenant_id === tenantId &&
          found.deleted_at === null
        ) {
          return { rows: [found], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0] ?? '');
        const limit = Number(params[1] ?? 50);
        const list = Array.from(rows.values())
          .filter(
            (row) => row.tenant_id === tenantId && row.deleted_at === null
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit);
        return { rows: list, rowCount: list.length };
      }

      if (
        normalized.startsWith(
          'UPDATE public.r14_f17_storage_partition_catalog'
        ) &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const expectedVersion = Number(params[2]);
        const found = rows.get(id);
        if (
          !found ||
          found.tenant_id !== tenantId ||
          found.deleted_at !== null ||
          found.version !== expectedVersion
        ) {
          return { rows: [], rowCount: 0 };
        }
        const updated: StoredPartitionRow = {
          ...found,
          backup_status:
            params[3] !== null && params[3] !== undefined
              ? String(params[3])
              : found.backup_status,
          backup_policy:
            params[4] !== null && params[4] !== undefined
              ? String(params[4])
              : found.backup_policy,
          range_end:
            params[5] !== null && params[5] !== undefined
              ? String(params[5])
              : found.range_end,
          last_backup_checksum:
            params[6] !== null && params[6] !== undefined
              ? String(params[6])
              : found.last_backup_checksum,
          last_backup_at:
            params[7] !== null && params[7] !== undefined
              ? String(params[7])
              : found.last_backup_at,
          version: found.version + 1,
          updated_at: new Date().toISOString(),
        };
        rows.set(id, updated);
        return { rows: [updated], rowCount: 1 };
      }

      if (
        normalized.startsWith(
          'UPDATE public.r14_f17_storage_partition_catalog'
        ) &&
        normalized.includes('SET deleted_at = NOW()')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const found = rows.get(id);
        if (
          !found ||
          found.tenant_id !== tenantId ||
          found.deleted_at !== null
        ) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        const deleted: StoredPartitionRow = {
          ...found,
          deleted_at: now,
          updated_at: now,
          version: found.version + 1,
        };
        rows.set(id, deleted);
        return { rows: [deleted], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in test harness: ${normalized}`);
    },
    release: () => undefined,
  });

  return { clientFactory, rows };
}

function createMockAuthDbExecutor(
  apiKeyMap: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    query: async (
      _sql: string,
      params?: unknown[]
    ): Promise<AuthQueryResult> => {
      const keyHash = String(params?.[0] ?? '');
      const row = apiKeyMap.get(keyHash);
      return { rows: row ? [row] : [] };
    },
  };
}

function makeBearerToken(
  tenantId: string,
  roles: ('owner' | 'admin' | 'coach' | 'member' | 'viewer')[] = ['member']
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

function buildTestHarness(options?: { maxTokens?: number }) {
  const { clientFactory } = createMockPgClientFactory();
  const repository = new F17StoragePartitionRepository(clientFactory);
  const resilience = new TenantResilienceController({
    maxTokens: options?.maxTokens ?? 30,
    refillPerSec: 0,
    failureThreshold: 3,
    windowMs: 30_000,
  });

  const apiKeyMap = new Map<string, Record<string, unknown>>();
  const readOnlyRawKey = 'sf_ro_key_f17_test_token';
  apiKeyMap.set(sha256Hex(readOnlyRawKey), {
    id: 'key-ro-1',
    reference_id: TENANT_A,
    permissions: JSON.stringify({ readOnly: true }),
    enabled: true,
    expires_at: null,
  });

  const app = express();
  app.use(express.json());
  const router = createF17StoragePartitionRouter({
    repository,
    resilience,
    authOptions: {
      signingSecret: TEST_SIGNING_SECRET,
      dbExecutor: createMockAuthDbExecutor(apiKeyMap),
    },
  });
  app.use('/api/v2/storage-partitions', router);
  app.use(
    '/api/v2/rj_sparky_fitness/postgres-object-store-partitioning-backup',
    router
  );

  return { app, resilience, readOnlyRawKey };
}

const VALID_CREATE_PAYLOAD = {
  partitionKey: 'p_h14_2026_12',
  storageBackend: 'postgres_range' as const,
  tableOrBucket: 'public.nutrition_entries',
  rangeStart: '2026-12-01T00:00:00.000Z',
  rangeEnd: '2027-01-01T00:00:00.000Z',
  backupPolicy: {
    retentionDays: 90,
    pitrEnabled: true,
    snapshotCron: '0 3 * * *',
    encryptionKmsKey: 'kms/sparky-prod-storage-v1',
  },
};

describe('R14-F17 Storage Partitioning & Backup Production API', () => {
  it('returns 200 on /healthz with Cache-Control: no-store', async () => {
    const { app } = buildTestHarness();
    const res = await request(app).get('/api/v2/storage-partitions/healthz');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe('ok');
    expect(res.body.table).toBe('public.r14_f17_storage_partition_catalog');
  });

  it('rejects unauthenticated requests (401) and insufficient role / read-only / cross-tenant requests (403)', async () => {
    const { app, readOnlyRawKey } = buildTestHarness();

    const unauthRes = await request(app).get(
      '/api/v2/storage-partitions/partitions'
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers['cache-control']).toBe('no-store');

    const spoofRes = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A, ['owner'])}`)
      .set('x-actor-roles', 'owner');
    expect(spoofRes.status).toBe(401);

    const viewerWriteRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A, ['viewer'])}`)
      .send(VALID_CREATE_PAYLOAD);
    expect(viewerWriteRes.status).toBe(403);

    const readOnlyApiKeyRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('x-api-key', readOnlyRawKey)
      .send(VALID_CREATE_PAYLOAD);
    expect(readOnlyApiKeyRes.status).toBe(403);

    const crossTenantRes = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A, ['member'])}`)
      .set('x-tenant-id', TENANT_B);
    expect(crossTenantRes.status).toBe(403);
  });

  it('returns 400 for invalid partition registration payloads', async () => {
    const { app } = buildTestHarness();
    const token = makeBearerToken(TENANT_A, ['member']);

    const badRangeRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ...VALID_CREATE_PAYLOAD,
        rangeStart: '2027-01-01T00:00:00.000Z',
        rangeEnd: '2026-12-01T00:00:00.000Z',
      });

    expect(badRangeRes.status).toBe(400);
    expect(badRangeRes.body.error.code).toBe('INVALID_PAYLOAD');
  });

  it('creates a partition (201), replays idempotently (200), and rejects payload mismatch (409)', async () => {
    const { app } = buildTestHarness();
    const token = makeBearerToken(TENANT_A, ['admin']);

    const createRes = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/postgres-object-store-partitioning-backup/partitions'
      )
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f17-001')
      .send(VALID_CREATE_PAYLOAD);

    expect(createRes.status).toBe(201);
    expect(createRes.body.replayed).toBe(false);
    expect(createRes.body.partition.version).toBe(1);
    expect(createRes.body.event.specversion).toBe('1.0');
    expect(createRes.body.event.type).toBe(
      'com.vitatalent.r14.postgres_object_store_partitioning_backup.v1'
    );

    const replayRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f17-001')
      .send(VALID_CREATE_PAYLOAD);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.partition.id).toBe(createRes.body.partition.id);

    const mismatchRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f17-001')
      .send({
        ...VALID_CREATE_PAYLOAD,
        partitionKey: 'p_h14_2026_12_mutated',
      });

    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('enforces optimistic locking on PATCH (409 on stale version, 200 on current version)', async () => {
    const { app } = buildTestHarness();
    const token = makeBearerToken(TENANT_A, ['member']);

    const createRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_CREATE_PAYLOAD);

    const partitionId = String(createRes.body.partition.id);

    const stalePatch = await request(app)
      .patch(`/api/v2/storage-partitions/partitions/${partitionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 99,
        backupStatus: 'verified',
      });

    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(stalePatch.body.error.currentVersion).toBe(1);

    const validPatch = await request(app)
      .patch(`/api/v2/storage-partitions/partitions/${partitionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 1,
        backupStatus: 'verified',
        lastBackupChecksum: 'sha256:abcdef1234567890',
        lastBackupAt: '2026-12-19T00:00:00.000Z',
      });

    expect(validPatch.status).toBe(200);
    expect(validPatch.body.partition.version).toBe(2);
    expect(validPatch.body.partition.backupStatus).toBe('verified');
  });

  it('soft-deletes partitions (200) and prevents resurrection on subsequent GET/DELETE (404)', async () => {
    const { app } = buildTestHarness();
    const token = makeBearerToken(TENANT_A, ['owner']);

    const createRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_CREATE_PAYLOAD);

    const partitionId = String(createRes.body.partition.id);

    const deleteRes = await request(app)
      .delete(`/api/v2/storage-partitions/partitions/${partitionId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);
    expect(deleteRes.body.partition.deletedAt).not.toBeNull();

    const getAfterDelete = await request(app)
      .get(`/api/v2/storage-partitions/partitions/${partitionId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfterDelete.status).toBe(404);

    const secondDelete = await request(app)
      .delete(`/api/v2/storage-partitions/partitions/${partitionId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(secondDelete.status).toBe(404);
  });

  it('enforces per-tenant rate limiting (429) without impacting other tenants and supports degraded fallback', async () => {
    const { app, resilience } = buildTestHarness({ maxTokens: 2 });
    const tokenA = makeBearerToken(TENANT_A, ['member']);
    const tokenB = makeBearerToken(TENANT_B, ['member']);

    const first = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(first.status).toBe(200);

    const second = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(second.status).toBe(200);

    const limited = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');

    resilience.setTenantDegraded(TENANT_B, true);
    const degradedList = await request(app)
      .get('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(degradedList.status).toBe(200);
    expect(degradedList.body.degraded).toBe(true);
    expect(degradedList.headers['x-degraded-mode']).toBe('true');
  });

  it('streams partition state and CloudEvent via SSE on GET /partitions/:id/stream', async () => {
    const { app } = buildTestHarness();
    const token = makeBearerToken(TENANT_A, ['member']);

    const createRes = await request(app)
      .post('/api/v2/storage-partitions/partitions')
      .set('Authorization', `Bearer ${token}`)
      .send(VALID_CREATE_PAYLOAD);

    const partitionId = String(createRes.body.partition.id);

    const sseRes = await request(app)
      .get(`/api/v2/storage-partitions/partitions/${partitionId}/stream`)
      .set('Authorization', `Bearer ${token}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: partition.snapshot');
    expect(sseRes.text).toContain('event: partition.cloudevent');
    expect(sseRes.text).toContain(
      'com.vitatalent.r14.postgres_object_store_partitioning_backup.v1'
    );
    expect(sseRes.text).toContain('event: partition.complete');
  });
});
