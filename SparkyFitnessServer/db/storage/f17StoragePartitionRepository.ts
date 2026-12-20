import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../poolManager.js';

export type StorageBackend =
  'postgres_range' | 'postgres_hash' | 'object_store_s3' | 'object_store_gcs';

export type StoragePartitionStatus =
  'scheduled' | 'active' | 'backing_up' | 'verified' | 'archived' | 'failed';

export interface BackupPolicy {
  retentionDays: number;
  pitrEnabled: boolean;
  snapshotCron: string;
  encryptionKmsKey?: string;
}

export interface StoragePartitionRecord {
  id: string;
  tenantId: string;
  partitionKey: string;
  storageBackend: StorageBackend;
  tableOrBucket: string;
  tenantHashBucket: number;
  rangeStart: string;
  rangeEnd: string;
  backupPolicy: BackupPolicy;
  backupStatus: StoragePartitionStatus;
  lastBackupChecksum: string | null;
  lastBackupAt: string | null;
  idempotencyKey: string | null;
  payloadHash: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CreateStoragePartitionInput {
  tenantId: string;
  partitionKey: string;
  storageBackend: StorageBackend;
  tableOrBucket: string;
  tenantHashBucket: number;
  rangeStart: string;
  rangeEnd: string;
  backupPolicy: BackupPolicy;
  backupStatus?: StoragePartitionStatus;
  idempotencyKey?: string;
}

export interface CreateOrReplayPartitionResult {
  record: StoragePartitionRecord;
  replayed: boolean;
  payloadMismatch: boolean;
}

export interface UpdateStoragePartitionInput {
  tenantId: string;
  id: string;
  expected_version: number;
  backupStatus?: StoragePartitionStatus;
  backupPolicy?: BackupPolicy;
  rangeEnd?: string;
  lastBackupChecksum?: string;
  lastBackupAt?: string;
}

const VALID_BACKENDS = new Set<StorageBackend>([
  'postgres_range',
  'postgres_hash',
  'object_store_s3',
  'object_store_gcs',
]);

const VALID_STATUSES = new Set<StoragePartitionStatus>([
  'scheduled',
  'active',
  'backing_up',
  'verified',
  'archived',
  'failed',
]);

const SELECT_COLUMNS = `
  id,
  tenant_id,
  partition_key,
  storage_backend,
  table_or_bucket,
  tenant_hash_bucket,
  range_start,
  range_end,
  backup_policy,
  backup_status,
  last_backup_checksum,
  last_backup_at,
  idempotency_key,
  payload_hash,
  version,
  created_at,
  updated_at,
  deleted_at
`;

export function computeTenantHashBucket(
  tenantId: string,
  bucketCount = 64
): number {
  const safeCount = Math.max(1, Math.min(1024, Math.trunc(bucketCount)));
  const digest = computeSha256Hex(tenantId);
  const numericPrefix = Number.parseInt(digest.slice(0, 8), 16);
  return numericPrefix % safeCount;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date(0).toISOString();
}

function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toIsoString(value);
}

function parseBackupPolicy(value: unknown): BackupPolicy {
  const raw =
    typeof value === 'string'
      ? (JSON.parse(value) as Record<string, unknown>)
      : typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {};

  const retentionDays =
    typeof raw.retentionDays === 'number' && Number.isFinite(raw.retentionDays)
      ? Math.trunc(raw.retentionDays)
      : 30;
  const pitrEnabled = raw.pitrEnabled === true;
  const snapshotCron =
    typeof raw.snapshotCron === 'string' && raw.snapshotCron.length > 0
      ? raw.snapshotCron
      : '0 2 * * *';
  const encryptionKmsKey =
    typeof raw.encryptionKmsKey === 'string' && raw.encryptionKmsKey.length > 0
      ? raw.encryptionKmsKey
      : undefined;

  return encryptionKmsKey
    ? { retentionDays, pitrEnabled, snapshotCron, encryptionKmsKey }
    : { retentionDays, pitrEnabled, snapshotCron };
}

function mapRow(row: Record<string, unknown>): StoragePartitionRecord {
  const rawBackend =
    typeof row.storage_backend === 'string'
      ? row.storage_backend
      : 'postgres_range';
  const storageBackend: StorageBackend = VALID_BACKENDS.has(
    rawBackend as StorageBackend
  )
    ? (rawBackend as StorageBackend)
    : 'postgres_range';

  const rawStatus =
    typeof row.backup_status === 'string' ? row.backup_status : 'scheduled';
  const backupStatus: StoragePartitionStatus = VALID_STATUSES.has(
    rawStatus as StoragePartitionStatus
  )
    ? (rawStatus as StoragePartitionStatus)
    : 'scheduled';

  const tenantHashBucket =
    typeof row.tenant_hash_bucket === 'number'
      ? Math.trunc(row.tenant_hash_bucket)
      : Number.parseInt(String(row.tenant_hash_bucket ?? '0'), 10) || 0;

  const version =
    typeof row.version === 'number'
      ? Math.trunc(row.version)
      : Number.parseInt(String(row.version ?? '1'), 10) || 1;

  return {
    id: String(row.id ?? ''),
    tenantId: String(row.tenant_id ?? ''),
    partitionKey: String(row.partition_key ?? ''),
    storageBackend,
    tableOrBucket: String(row.table_or_bucket ?? ''),
    tenantHashBucket,
    rangeStart: toIsoString(row.range_start),
    rangeEnd: toIsoString(row.range_end),
    backupPolicy: parseBackupPolicy(row.backup_policy),
    backupStatus,
    lastBackupChecksum:
      typeof row.last_backup_checksum === 'string'
        ? row.last_backup_checksum
        : null,
    lastBackupAt: toNullableIsoString(row.last_backup_at),
    idempotencyKey:
      typeof row.idempotency_key === 'string' ? row.idempotency_key : null,
    payloadHash: String(row.payload_hash ?? ''),
    version,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    deletedAt: toNullableIsoString(row.deleted_at),
  };
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as Promise<DbClientLike>;
}

export class F17StoragePartitionRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  private async withClient<T>(
    tenantId: string,
    work: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await work(client);
    } finally {
      client.release?.();
    }
  }

  public async createOrReplayPartition(
    input: CreateStoragePartitionInput
  ): Promise<CreateOrReplayPartitionResult> {
    const canonicalPayload = {
      partitionKey: input.partitionKey,
      storageBackend: input.storageBackend,
      tableOrBucket: input.tableOrBucket,
      tenantHashBucket: input.tenantHashBucket,
      rangeStart: input.rangeStart,
      rangeEnd: input.rangeEnd,
      backupPolicy: input.backupPolicy,
      backupStatus: input.backupStatus ?? 'scheduled',
    };
    const payloadHash = computeSha256Hex(canonicalPayload);

    return this.withClient(input.tenantId, async (client) => {
      if (input.idempotencyKey) {
        const existingRes = await client.query(
          `
            SELECT ${SELECT_COLUMNS}
            FROM public.r14_f17_storage_partition_catalog
            WHERE tenant_id = $1
              AND idempotency_key = $2
              AND deleted_at IS NULL
            LIMIT 1
          `,
          [input.tenantId, input.idempotencyKey]
        );
        const existingRow = existingRes.rows[0];
        if (existingRow) {
          const existingRecord = mapRow(existingRow);
          if (existingRecord.payloadHash !== payloadHash) {
            return {
              record: existingRecord,
              replayed: false,
              payloadMismatch: true,
            };
          }
          return {
            record: existingRecord,
            replayed: true,
            payloadMismatch: false,
          };
        }
      }

      const id = randomUUID();
      const insertRes = await client.query(
        `
          INSERT INTO public.r14_f17_storage_partition_catalog (
            id,
            tenant_id,
            partition_key,
            storage_backend,
            table_or_bucket,
            tenant_hash_bucket,
            range_start,
            range_end,
            backup_policy,
            backup_status,
            idempotency_key,
            payload_hash,
            version,
            created_at,
            updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7::timestamptz, $8::timestamptz,
            $9::jsonb, $10, $11, $12,
            1, NOW(), NOW()
          )
          RETURNING ${SELECT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.partitionKey,
          input.storageBackend,
          input.tableOrBucket,
          input.tenantHashBucket,
          input.rangeStart,
          input.rangeEnd,
          JSON.stringify(input.backupPolicy),
          input.backupStatus ?? 'scheduled',
          input.idempotencyKey ?? null,
          payloadHash,
        ]
      );

      const createdRow = insertRes.rows[0];
      if (!createdRow) {
        throw new Error(
          'Failed to insert partition into public.r14_f17_storage_partition_catalog.'
        );
      }

      return {
        record: mapRow(createdRow),
        replayed: false,
        payloadMismatch: false,
      };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<StoragePartitionRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT ${SELECT_COLUMNS}
          FROM public.r14_f17_storage_partition_catalog
          WHERE tenant_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return res.rows.map((row) => mapRow(row));
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<StoragePartitionRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT ${SELECT_COLUMNS}
          FROM public.r14_f17_storage_partition_catalog
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [tenantId, id]
      );
      const row = res.rows[0];
      return row ? mapRow(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateStoragePartitionInput
  ): Promise<StoragePartitionRecord | null> {
    return this.withClient(input.tenantId, async (client) => {
      const res = await client.query(
        `
          UPDATE public.r14_f17_storage_partition_catalog
          SET
            backup_status = COALESCE($4, backup_status),
            backup_policy = COALESCE($5::jsonb, backup_policy),
            range_end = COALESCE($6::timestamptz, range_end),
            last_backup_checksum = COALESCE($7, last_backup_checksum),
            last_backup_at = COALESCE($8::timestamptz, last_backup_at),
            version = version + 1,
            updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          RETURNING ${SELECT_COLUMNS}
        `,
        [
          input.tenantId,
          input.id,
          input.expected_version,
          input.backupStatus ?? null,
          input.backupPolicy ? JSON.stringify(input.backupPolicy) : null,
          input.rangeEnd ?? null,
          input.lastBackupChecksum ?? null,
          input.lastBackupAt ?? null,
        ]
      );
      const row = res.rows[0];
      return row ? mapRow(row) : null;
    });
  }

  public async softDelete(
    tenantId: string,
    id: string
  ): Promise<StoragePartitionRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
          UPDATE public.r14_f17_storage_partition_catalog
          SET
            deleted_at = NOW(),
            updated_at = NOW(),
            version = version + 1
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          RETURNING ${SELECT_COLUMNS}
        `,
        [tenantId, id]
      );
      const row = res.rows[0];
      return row ? mapRow(row) : null;
    });
  }
}
