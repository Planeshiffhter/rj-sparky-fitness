import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import {
  type DbClientFactory,
  type DbClientLike,
} from '../prod/batch1Runtime.js';

export class DeviceDisconnected extends Error {}
export class CursorConflict extends Error {}
export interface WearableSample {
  sample_id: string;
  observed_at: string;
  metric: 'steps' | 'heart_rate_bpm' | 'sleep_minutes' | 'distance_m';
  value: number;
}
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
  samples?: WearableSample[];
  previousCursor?: string | null;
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

  private async lockDevice(
    client: DbClientLike,
    tenantId: string,
    provider: WearableProvider,
    deviceId: string
  ) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      JSON.stringify([tenantId, provider, deviceId]),
    ]);
  }
  public async disconnect(
    tenantId: string,
    provider: WearableProvider,
    deviceId: string
  ) {
    return this.withClient(tenantId, async (client) => {
      await client.query('BEGIN');
      try {
        await this.lockDevice(client, tenantId, provider, deviceId);
        const result = await client.query(
          `UPDATE public.r14_f03_wearable_sync_jobs SET
 payload_json=(payload_json-'samples')||'{"disconnected":true}'::jsonb,
 deleted_at=COALESCE(deleted_at,NOW()),updated_at=NOW(),version=version+1
 WHERE tenant_id=$1 AND provider=$2 AND COALESCE(payload_json->>'device_id','default')=$3
 AND payload_json->>'disconnected' IS DISTINCT FROM 'true' RETURNING id`,
          [tenantId, provider, deviceId]
        );
        await client.query('COMMIT');
        return result.rows.length;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    });
  }
  private async deviceCursor(
    client: DbClientLike,
    tenantId: string,
    provider: WearableProvider,
    deviceId: string
  ) {
    const result = await client.query(
      `SELECT sync_cursor FROM public.r14_f03_wearable_sync_jobs
 WHERE tenant_id=$1 AND provider=$2 AND COALESCE(payload_json->>'device_id','default')=$3
 AND deleted_at IS NULL AND status='completed' AND webhook_verified
 ORDER BY created_at DESC,id DESC LIMIT 1`,
      [tenantId, provider, deviceId]
    );
    return result.rows[0] ? String(result.rows[0].sync_cursor) : null;
  }
  public async lastCursor(
    tenantId: string,
    provider: WearableProvider,
    deviceId: string
  ) {
    return this.withClient(tenantId, (client) =>
      this.deviceCursor(client, tenantId, provider, deviceId)
    );
  }
  public async createJob(
    input: CreateWearableSyncJobInput
  ): Promise<WearableSyncJobRow> {
    const id = input.id ?? randomUUID();
    const status: WearableSyncStatus = input.status ?? 'completed';
    const idempotencyKey = input.idempotencyKey ?? null;

    return this.withClient(input.tenantId, async (client) => {
      await client.query('BEGIN');
      try {
        const deviceId = input.deviceId ?? 'default';
        await this.lockDevice(client, input.tenantId, input.provider, deviceId);
        const identity = [input.tenantId, input.provider, deviceId];
        const state = await client.query(
          `SELECT bool_or(payload_json->>'disconnected'='true') AS revoked,
 bool_or(idempotency_key=$4) AS replay,
 bool_or(sync_cursor=$5 AND idempotency_key<>$4) AS duplicate
 FROM public.r14_f03_wearable_sync_jobs WHERE tenant_id=$1 AND provider=$2 AND COALESCE(payload_json->>'device_id','default')=$3`,
          [...identity, idempotencyKey, input.syncCursor]
        );
        if (state.rows[0]?.revoked === true) throw new DeviceDisconnected();
        if (state.rows[0]?.replay !== true) {
          if (state.rows[0]?.duplicate === true) throw new CursorConflict();
          if (
            input.previousCursor !== undefined &&
            (await this.deviceCursor(
              client,
              input.tenantId,
              input.provider,
              deviceId
            )) !== input.previousCursor
          )
            throw new CursorConflict();
        }
        const received = input.samples ?? [];
        const known = new Set<string>();
        if (received.length) {
          const seen = await client.query(
            `SELECT DISTINCT sample->>'sample_id' AS sample_id FROM public.r14_f03_wearable_sync_jobs j
 CROSS JOIN LATERAL jsonb_array_elements(j.payload_json->'samples') sample
 WHERE j.tenant_id=$1 AND j.provider=$2 AND COALESCE(j.payload_json->>'device_id','default')=$3 AND sample->>'sample_id'=ANY($4::text[])`,
            [...identity, received.map((s) => s.sample_id)]
          );
          for (const row of seen.rows) known.add(String(row.sample_id));
        }
        const fresh = received.filter((sample) => {
          if (known.has(sample.sample_id)) return false;
          known.add(sample.sample_id);
          return true;
        });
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text,jsonb_build_object('createDigest',$10::text,'device_id',$11::text,'samples',$12::jsonb,'sampleBatch',$13::boolean), 1, NULL, clock_timestamp(), clock_timestamp())
        RETURNING ${SELECT_COLUMNS}
      `;
        const result = await client.query(sql, [
          id,
          input.tenantId,
          input.actorId,
          input.provider,
          input.syncCursor,
          input.samples ? fresh.length : input.recordsIngested,
          status,
          input.webhookVerified,
          idempotencyKey,
          input.auditChecksum,
          deviceId,
          JSON.stringify(fresh),
          Boolean(input.samples),
        ]);
        const row = result.rows[0];
        if (!row) {
          throw new Error('Failed to insert wearable sync job row.');
        }
        await client.query('COMMIT');
        return row as unknown as WearableSyncJobRow;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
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
          AND version = $3 AND payload_json->>'sampleBatch' IS DISTINCT FROM 'true'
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
