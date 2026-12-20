import { createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type F55CrdtMergeStrategy = 'set_lww_crdt' | 'or_set_crdt';
export type F55SyncStatus =
  'synced' | 'sla_breach' | 'conflict_resolved' | 'deleted';

export const F55_MAX_LOST_SETS_SLA = 0;

export interface F55OfflineSqliteSyncRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  device_label: string;
  device_cache_encrypted: boolean;
  crdt_merge_strategy: F55CrdtMergeStrategy;
  merged_set_count: number;
  lost_sets_count: number;
  delta_checksum: string;
  sync_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateOfflineSqliteSyncInput {
  tenantId: string;
  idempotencyKey: string;
  deviceLabel: string;
  deviceCacheEncrypted: boolean;
  crdtMergeStrategy: F55CrdtMergeStrategy;
  localSetIds: string[];
  remoteSetIds: string[];
  lostSetsCount?: number;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateOfflineSqliteSyncInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  deviceLabel?: string;
  deviceCacheEncrypted?: boolean;
  crdtMergeStrategy?: F55CrdtMergeStrategy;
  mergedSetCount?: number;
  lostSetsCount?: number;
  status?: 'synced' | 'sla_breach' | 'conflict_resolved';
}

export class F55UnencryptedCacheRejectedError extends Error {
  public readonly deviceLabel: string;

  constructor(deviceLabel: string) {
    super(
      `Unencrypted device cache rejected for device "${deviceLabel}": device_cache_encrypted must be true`
    );
    this.name = 'F55UnencryptedCacheRejectedError';
    this.deviceLabel = deviceLabel;
  }
}

export function mergeCrdtSetIds(
  localSetIds: readonly string[],
  remoteSetIds: readonly string[]
): { mergedSetIds: string[]; mergedSetCount: number } {
  const union = new Set<string>([...localSetIds, ...remoteSetIds]);
  const mergedSetIds = Array.from(union).sort();
  return { mergedSetIds, mergedSetCount: mergedSetIds.length };
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F55OfflineSqliteRepository {
  private readonly clientFactory: DbClientFactory;
  private readonly signingSecret?: string;
  private readonly ephemeralSecret: string;

  constructor(
    clientFactory: DbClientFactory = defaultClientFactory,
    signingSecret?: string
  ) {
    this.clientFactory = clientFactory;
    this.signingSecret = signingSecret;
    this.ephemeralSecret = randomBytes(32).toString('hex');
  }

  private resolveSigningKey(override?: string): string {
    return (
      override ??
      this.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.JWT_SECRET ??
      this.ephemeralSecret
    );
  }

  private computeSyncHmac(payload: string, overrideSecret?: string): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateOfflineSqliteSyncInput): Promise<{
    item: F55OfflineSqliteSyncRow;
    idempotentReplay: boolean;
    slaMet: boolean;
    mergedSetIds: string[];
  }> {
    if (input.deviceCacheEncrypted !== true) {
      throw new F55UnencryptedCacheRejectedError(input.deviceLabel);
    }

    const { mergedSetIds, mergedSetCount } = mergeCrdtSetIds(
      input.localSetIds,
      input.remoteSetIds
    );
    const lostSetsCount = input.lostSetsCount ?? 0;

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F55OfflineSqliteSyncRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.lost_sets_count) === F55_MAX_LOST_SETS_SLA,
          mergedSetIds,
        };
      }

      const deltaChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        deviceLabel: input.deviceLabel,
        deviceCacheEncrypted: input.deviceCacheEncrypted,
        crdtMergeStrategy: input.crdtMergeStrategy,
        mergedSetIds,
        mergedSetCount,
        lostSetsCount,
      });

      const syncHmacPayload = `${input.tenantId}:${input.deviceLabel}:${deltaChecksum}:${mergedSetCount}:${lostSetsCount}`;
      const syncHmac = this.computeSyncHmac(
        syncHmacPayload,
        input.signingSecret
      );

      const slaMet = lostSetsCount === F55_MAX_LOST_SETS_SLA;
      const status: F55SyncStatus = slaMet ? 'synced' : 'sla_breach';

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        deviceLabel: input.deviceLabel,
        deviceCacheEncrypted: input.deviceCacheEncrypted,
        crdtMergeStrategy: input.crdtMergeStrategy,
        mergedSetCount,
        lostSetsCount,
        deltaChecksum,
        syncHmac,
        status,
      });

      const payloadToStore: Record<string, unknown> = {
        ...input.payloadJson,
        merged_set_ids: mergedSetIds,
      };

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_offline_sqlite_syncs_f55 (
           tenant_id, idempotency_key, device_label, device_cache_encrypted,
           crdt_merge_strategy, merged_set_count, lost_sets_count,
           delta_checksum, sync_hmac, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.deviceLabel,
          input.deviceCacheEncrypted,
          input.crdtMergeStrategy,
          mergedSetCount,
          lostSetsCount,
          deltaChecksum,
          syncHmac,
          status,
          JSON.stringify(payloadToStore),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F55OfflineSqliteSyncRow,
        idempotentReplay: false,
        slaMet,
        mergedSetIds,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F55OfflineSqliteSyncRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F55OfflineSqliteSyncRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F55OfflineSqliteSyncRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_offline_sqlite_syncs_f55
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F55OfflineSqliteSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateOfflineSqliteSyncInput
  ): Promise<F55OfflineSqliteSyncRow | null> {
    if (input.deviceCacheEncrypted === false) {
      throw new F55UnencryptedCacheRejectedError(input.deviceLabel ?? input.id);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        deviceLabel: input.deviceLabel ?? null,
        deviceCacheEncrypted: input.deviceCacheEncrypted ?? null,
        crdtMergeStrategy: input.crdtMergeStrategy ?? null,
        mergedSetCount: input.mergedSetCount ?? null,
        lostSetsCount: input.lostSetsCount ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_offline_sqlite_syncs_f55
         SET device_label = COALESCE($4, device_label),
             device_cache_encrypted = COALESCE($5, device_cache_encrypted),
             crdt_merge_strategy = COALESCE($6, crdt_merge_strategy),
             merged_set_count = COALESCE($7, merged_set_count),
             lost_sets_count = COALESCE($8, lost_sets_count),
             status = COALESCE($9, status),
             audit_checksum = $10,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.deviceLabel ?? null,
          input.deviceCacheEncrypted ?? null,
          input.crdtMergeStrategy ?? null,
          input.mergedSetCount ?? null,
          input.lostSetsCount ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F55OfflineSqliteSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_offline_sqlite_syncs_f55
         SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [id, tenantId]
      );
      return res.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
