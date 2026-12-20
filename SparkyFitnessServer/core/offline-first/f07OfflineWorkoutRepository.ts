import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../prod/batch1Runtime.js';

export type OfflineWorkoutSyncStatus =
  'queued' | 'syncing' | 'synced' | 'conflict' | 'failed' | 'deleted';

export type ConflictResolutionStrategy =
  'client_wins' | 'server_wins' | 'merged' | 'manual';

export interface OfflineWorkoutSetEntry {
  exercise_key: string;
  exercise_name: string;
  reps: number;
  weight_kg: number;
  rpe?: number;
  completed: boolean;
}

export interface OfflineWorkoutPayload {
  duration_seconds: number;
  notes?: string;
  sets: OfflineWorkoutSetEntry[];
}

export interface OfflineWorkoutSyncRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  device_id: string;
  workout_name: string;
  offline_payload: OfflineWorkoutPayload;
  client_sequence: number;
  sync_status: OfflineWorkoutSyncStatus;
  conflict_resolution: ConflictResolutionStrategy;
  version: number;
  idempotency_key: string | null;
  audit_checksum: string;
  recorded_at: string;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateOrReplaySyncInput {
  id?: string;
  tenantId: string;
  actorId: string;
  deviceId: string;
  workoutName: string;
  offlinePayload: OfflineWorkoutPayload;
  clientSequence: number;
  syncStatus?: Exclude<OfflineWorkoutSyncStatus, 'deleted'>;
  conflictResolution?: ConflictResolutionStrategy;
  recordedAt: string;
  idempotencyKey?: string | null;
}

export interface CreateOrReplaySyncResult {
  item: OfflineWorkoutSyncRow;
  idempotentReplay: boolean;
}

export interface UpdateOfflineWorkoutSyncInput {
  id: string;
  tenantId: string;
  actorId: string;
  expectedVersion: number;
  workoutName?: string;
  offlinePayload?: OfflineWorkoutPayload;
  clientSequence?: number;
  syncStatus?: Exclude<OfflineWorkoutSyncStatus, 'deleted'>;
  conflictResolution?: ConflictResolutionStrategy;
}

const SELECT_COLUMNS = `
  id,
  tenant_id,
  actor_id,
  device_id,
  workout_name,
  offline_payload,
  client_sequence,
  sync_status,
  conflict_resolution,
  version,
  idempotency_key,
  audit_checksum,
  recorded_at,
  synced_at,
  created_at,
  updated_at,
  deleted_at
`;

function parseOfflinePayload(raw: unknown): OfflineWorkoutPayload {
  if (typeof raw === 'string') {
    const parsed = JSON.parse(raw) as OfflineWorkoutPayload;
    return parsed;
  }
  return raw as OfflineWorkoutPayload;
}

function mapRow(raw: Record<string, unknown>): OfflineWorkoutSyncRow {
  return {
    id: String(raw.id),
    tenant_id: String(raw.tenant_id),
    actor_id: String(raw.actor_id),
    device_id: String(raw.device_id),
    workout_name: String(raw.workout_name),
    offline_payload: parseOfflinePayload(raw.offline_payload),
    client_sequence: Number(raw.client_sequence),
    sync_status: String(raw.sync_status) as OfflineWorkoutSyncStatus,
    conflict_resolution: String(
      raw.conflict_resolution
    ) as ConflictResolutionStrategy,
    version: Number(raw.version),
    idempotency_key:
      raw.idempotency_key === null || raw.idempotency_key === undefined
        ? null
        : String(raw.idempotency_key),
    audit_checksum: String(raw.audit_checksum),
    recorded_at:
      raw.recorded_at instanceof Date
        ? raw.recorded_at.toISOString()
        : String(raw.recorded_at),
    synced_at:
      raw.synced_at === null || raw.synced_at === undefined
        ? null
        : raw.synced_at instanceof Date
          ? raw.synced_at.toISOString()
          : String(raw.synced_at),
    created_at:
      raw.created_at instanceof Date
        ? raw.created_at.toISOString()
        : String(raw.created_at),
    updated_at:
      raw.updated_at instanceof Date
        ? raw.updated_at.toISOString()
        : String(raw.updated_at),
    deleted_at:
      raw.deleted_at === null || raw.deleted_at === undefined
        ? null
        : raw.deleted_at instanceof Date
          ? raw.deleted_at.toISOString()
          : String(raw.deleted_at),
  };
}

export class F07OfflineWorkoutRepository {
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

  public async createOrReplaySync(
    input: CreateOrReplaySyncInput
  ): Promise<CreateOrReplaySyncResult> {
    const idempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    return this.withClient(input.tenantId, async (client) => {
      if (idempotencyKey) {
        const lookupSql = `
          SELECT ${SELECT_COLUMNS}
          FROM public.r14_f07_offline_workout_sync
          WHERE tenant_id = $1
            AND idempotency_key = $2
            AND deleted_at IS NULL
          LIMIT 1
        `;
        const existingResult = await client.query(lookupSql, [
          input.tenantId,
          idempotencyKey,
        ]);
        const existingRow = existingResult.rows[0];
        if (existingRow) {
          return {
            item: mapRow(existingRow),
            idempotentReplay: true,
          };
        }
      }

      const id = input.id ?? randomUUID();
      const syncStatus = input.syncStatus ?? 'synced';
      const conflictResolution = input.conflictResolution ?? 'client_wins';
      const auditChecksum = computeSha256Hex({
        tenant_id: input.tenantId,
        actor_id: input.actorId,
        device_id: input.deviceId,
        workout_name: input.workoutName,
        offline_payload: input.offlinePayload,
        client_sequence: input.clientSequence,
        sync_status: syncStatus,
        conflict_resolution: conflictResolution,
        recorded_at: input.recordedAt,
        idempotency_key: idempotencyKey,
      });

      const insertSql = `
        INSERT INTO public.r14_f07_offline_workout_sync (
          id,
          tenant_id,
          actor_id,
          device_id,
          workout_name,
          offline_payload,
          client_sequence,
          sync_status,
          conflict_resolution,
          version,
          idempotency_key,
          audit_checksum,
          recorded_at,
          synced_at,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          $6::jsonb,
          $7,
          $8,
          $9,
          1,
          $10,
          $11,
          $12,
          CASE WHEN $8 = 'synced' THEN NOW() ELSE NULL END,
          NOW(),
          NOW(),
          NULL
        )
        RETURNING ${SELECT_COLUMNS}
      `;

      const insertResult = await client.query(insertSql, [
        id,
        input.tenantId,
        input.actorId,
        input.deviceId,
        input.workoutName,
        JSON.stringify(input.offlinePayload),
        input.clientSequence,
        syncStatus,
        conflictResolution,
        idempotencyKey,
        auditChecksum,
        input.recordedAt,
      ]);

      const insertedRow = insertResult.rows[0];
      if (!insertedRow) {
        throw new Error('Failed to insert offline workout sync row.');
      }

      return {
        item: mapRow(insertedRow),
        idempotentReplay: false,
      };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<OfflineWorkoutSyncRow[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);

    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f07_offline_workout_sync
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
      `;
      const result = await client.query(sql, [tenantId, safeLimit]);
      return result.rows.map((row) => mapRow(row));
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<OfflineWorkoutSyncRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f07_offline_workout_sync
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const result = await client.query(sql, [id, tenantId]);
      const row = result.rows[0];
      return row ? mapRow(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateOfflineWorkoutSyncInput
  ): Promise<OfflineWorkoutSyncRow | null> {
    const auditChecksum = computeSha256Hex({
      id: input.id,
      tenant_id: input.tenantId,
      actor_id: input.actorId,
      expected_version: input.expectedVersion,
      workout_name: input.workoutName ?? null,
      offline_payload: input.offlinePayload ?? null,
      client_sequence: input.clientSequence ?? null,
      sync_status: input.syncStatus ?? null,
      conflict_resolution: input.conflictResolution ?? null,
    });

    return this.withClient(input.tenantId, async (client) => {
      const sql = `
        UPDATE public.r14_f07_offline_workout_sync
        SET workout_name = COALESCE($4, workout_name),
            offline_payload = COALESCE($5::jsonb, offline_payload),
            client_sequence = COALESCE($6, client_sequence),
            sync_status = COALESCE($7, sync_status),
            conflict_resolution = COALESCE($8, conflict_resolution),
            audit_checksum = $9,
            synced_at = CASE
              WHEN COALESCE($7, sync_status) = 'synced' THEN COALESCE(synced_at, NOW())
              ELSE synced_at
            END,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
          AND tenant_id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;

      const result = await client.query(sql, [
        input.id,
        input.tenantId,
        input.expectedVersion,
        input.workoutName ?? null,
        input.offlinePayload ? JSON.stringify(input.offlinePayload) : null,
        input.clientSequence ?? null,
        input.syncStatus ?? null,
        input.conflictResolution ?? null,
        auditChecksum,
      ]);

      const row = result.rows[0];
      return row ? mapRow(row) : null;
    });
  }

  public async softDelete(
    tenantId: string,
    id: string
  ): Promise<OfflineWorkoutSyncRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        UPDATE public.r14_f07_offline_workout_sync
        SET deleted_at = NOW(),
            sync_status = 'deleted',
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;
      const result = await client.query(sql, [id, tenantId]);
      const row = result.rows[0];
      return row ? mapRow(row) : null;
    });
  }
}
