import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import {
  type DbClientFactory,
  type DbClientLike,
} from '../prod/batch1Runtime.js';

export type WearableProvider = 'apple_health' | 'garmin' | 'oura' | 'whoop';

export type WearableSyncStatus = 'queued' | 'syncing' | 'completed' | 'failed';

export interface WearableSyncJobRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  provider: WearableProvider;
  device_id: string;
  sync_cursor: string;
  records_ingested: number;
  status: WearableSyncStatus;
  webhook_verified: boolean;
  idempotency_key: string | null;
  audit_checksum: string;
  version: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWearableSyncJobInput {
  id?: string;
  tenantId: string;
  actorId: string;
  provider: WearableProvider;
  deviceId?: string;
  syncCursor: string;
  recordsIngested: number;
  status?: WearableSyncStatus;
  webhookVerified: boolean;
  idempotencyKey?: string | null;
  auditChecksum: string;
}

export interface ListWearableSyncJobsOptions {
  provider?: WearableProvider;
  limit?: number;
}

export interface UpdateWearableSyncJobInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  syncCursor?: string;
  recordsIngested?: number;
  status?: WearableSyncStatus;
  auditChecksum: string;
}

export type UpdateWearableSyncJobResult =
  'CONFLICT' | 'NOT_FOUND' | WearableSyncJobRow;

const SELECT_COLUMNS = `
  id,
  tenant_id,
  actor_id,
  provider,
  COALESCE(payload_json->>'device_id','default') AS device_id,
  sync_cursor,
  records_ingested,
  status,
  webhook_verified,
  idempotency_key,
  audit_checksum,
  version,
  deleted_at,
  created_at,
  updated_at
`;

export class F03WearableSyncRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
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

  public async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    createDigest: string
  ): Promise<WearableSyncJobRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f03_wearable_sync_jobs
        WHERE tenant_id = $1
          AND idempotency_key = $2 AND payload_json->>'createDigest'=$3
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const result = await client.query(sql, [
        tenantId,
        idempotencyKey,
        createDigest,
      ]);
      const row = result.rows[0];
      return row ? (row as unknown as WearableSyncJobRow) : null;
    });
  }

  public async createJob(
    input: CreateWearableSyncJobInput
  ): Promise<WearableSyncJobRow> {
    const id = input.id ?? randomUUID();
    const status: WearableSyncStatus = input.status ?? 'completed';
    const idempotencyKey = input.idempotencyKey ?? null;

    return this.withClient(input.tenantId, async (client) => {
      const sql = `
        INSERT INTO public.r14_f03_wearable_sync_jobs (
          id,
          tenant_id,
          actor_id,
          provider,
          sync_cursor,
          records_ingested,
          status,
          webhook_verified,
          idempotency_key,
          audit_checksum,payload_json,
          version,
          deleted_at,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text,jsonb_build_object('createDigest',$10::text,'device_id',$11::text), 1, NULL, NOW(), NOW())
        RETURNING ${SELECT_COLUMNS}
      `;
      const result = await client.query(sql, [
        id,
        input.tenantId,
        input.actorId,
        input.provider,
        input.syncCursor,
        input.recordsIngested,
        status,
        input.webhookVerified,
        idempotencyKey,
        input.auditChecksum,
        input.deviceId ?? 'default',
      ]);
      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to insert wearable sync job row.');
      }
      return row as unknown as WearableSyncJobRow;
    });
  }

  public async listJobs(
    tenantId: string,
    options: ListWearableSyncJobsOptions = {}
  ): Promise<WearableSyncJobRow[]> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

    return this.withClient(tenantId, async (client) => {
      if (options.provider) {
        const sql = `
          SELECT ${SELECT_COLUMNS}
          FROM public.r14_f03_wearable_sync_jobs
          WHERE tenant_id = $1
            AND provider = $2
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT $3
        `;
        const result = await client.query(sql, [
          tenantId,
          options.provider,
          limit,
        ]);
        return result.rows.map((row) => row as unknown as WearableSyncJobRow);
      }

      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f03_wearable_sync_jobs
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
      `;
      const result = await client.query(sql, [tenantId, limit]);
      return result.rows.map((row) => row as unknown as WearableSyncJobRow);
    });
  }

  public async getJobById(
    tenantId: string,
    id: string
  ): Promise<WearableSyncJobRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f03_wearable_sync_jobs
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const result = await client.query(sql, [tenantId, id]);
      const row = result.rows[0];
      return row ? (row as unknown as WearableSyncJobRow) : null;
    });
  }

  public async updateJob(
    input: UpdateWearableSyncJobInput
  ): Promise<UpdateWearableSyncJobResult> {
    return this.withClient(input.tenantId, async (client) => {
      const updateSql = `
        UPDATE public.r14_f03_wearable_sync_jobs
        SET sync_cursor = COALESCE($4, sync_cursor),
            records_ingested = COALESCE($5, records_ingested),
            status = COALESCE($6, status),
            audit_checksum = $7,
            version = version + 1,
            updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;
      const updated = await client.query(updateSql, [
        input.tenantId,
        input.id,
        input.expectedVersion,
        input.syncCursor ?? null,
        input.recordsIngested ?? null,
        input.status ?? null,
        input.auditChecksum,
      ]);
      const row = updated.rows[0];
      if (row) {
        return row as unknown as WearableSyncJobRow;
      }

      const existsSql = `
        SELECT version
        FROM public.r14_f03_wearable_sync_jobs
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const existing = await client.query(existsSql, [
        input.tenantId,
        input.id,
      ]);
      return existing.rows.length > 0 ? 'CONFLICT' : 'NOT_FOUND';
    });
  }

  public async softDeleteJob(
    tenantId: string,
    id: string
  ): Promise<WearableSyncJobRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        UPDATE public.r14_f03_wearable_sync_jobs
        SET deleted_at = NOW(),
            version = version + 1,
            updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;
      const result = await client.query(sql, [tenantId, id]);
      const row = result.rows[0];
      return row ? (row as unknown as WearableSyncJobRow) : null;
    });
  }
}
