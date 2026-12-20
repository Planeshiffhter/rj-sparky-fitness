import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F39_SYNC_SLA_MS = 250;
export const F39_DEFAULT_VAULT_CIPHER = 'sqlcipher-aes-256';

export type F39OsPlatform = 'windows' | 'macos' | 'linux';

export type F39SessionStatus =
  'synced' | 'sla_breach' | 'airgapped' | 'deleted';

export interface F39DesktopSyncSessionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  device_fingerprint_sha256: string;
  os_platform: F39OsPlatform;
  airgapped_mode: boolean;
  pending_deltas: number;
  sync_latency_ms: number;
  vault_cipher: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateDesktopSyncSessionInput {
  tenantId: string;
  idempotencyKey: string;
  deviceIdentifier: string;
  osPlatform: F39OsPlatform;
  airgappedMode: boolean;
  pendingDeltas: number;
  syncLatencyMs: number;
  vaultCipher?: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateDesktopSyncSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  osPlatform?: F39OsPlatform;
  airgappedMode?: boolean;
  pendingDeltas?: number;
  syncLatencyMs?: number;
  vaultCipher?: string;
  status?: 'synced' | 'sla_breach' | 'airgapped';
}

export function deriveDesktopSessionStatus(
  syncLatencyMs: number,
  airgappedMode: boolean
): 'synced' | 'sla_breach' | 'airgapped' {
  const slaMet = syncLatencyMs < F39_SYNC_SLA_MS;
  if (!slaMet) {
    return 'sla_breach';
  }
  if (airgappedMode) {
    return 'airgapped';
  }
  return 'synced';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F39StandaloneDesktopRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateDesktopSyncSessionInput): Promise<{
    item: F39DesktopSyncSessionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_desktop_sync_sessions_f39
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F39DesktopSyncSessionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.sync_latency_ms < F39_SYNC_SLA_MS,
        };
      }

      const deviceFingerprintSha256 = computeSha256Hex(
        input.deviceIdentifier.trim()
      );
      const vaultCipher = input.vaultCipher?.trim() || F39_DEFAULT_VAULT_CIPHER;
      const slaMet = input.syncLatencyMs < F39_SYNC_SLA_MS;
      const status = !slaMet
        ? 'sla_breach'
        : input.airgappedMode
          ? 'airgapped'
          : 'synced';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        deviceFingerprintSha256,
        osPlatform: input.osPlatform,
        airgappedMode: input.airgappedMode,
        pendingDeltas: input.pendingDeltas,
        syncLatencyMs: input.syncLatencyMs,
        vaultCipher,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_desktop_sync_sessions_f39 (
           tenant_id, idempotency_key, device_fingerprint_sha256, os_platform,
           airgapped_mode, pending_deltas, sync_latency_ms, vault_cipher,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          deviceFingerprintSha256,
          input.osPlatform,
          input.airgappedMode,
          input.pendingDeltas,
          input.syncLatencyMs,
          vaultCipher,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F39DesktopSyncSessionRow,
        idempotentReplay: false,
        slaMet,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F39DesktopSyncSessionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_desktop_sync_sessions_f39
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F39DesktopSyncSessionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F39DesktopSyncSessionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_desktop_sync_sessions_f39
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F39DesktopSyncSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateDesktopSyncSessionInput
  ): Promise<F39DesktopSyncSessionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        osPlatform: input.osPlatform ?? null,
        airgappedMode: input.airgappedMode ?? null,
        pendingDeltas: input.pendingDeltas ?? null,
        syncLatencyMs: input.syncLatencyMs ?? null,
        vaultCipher: input.vaultCipher ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_desktop_sync_sessions_f39
         SET os_platform = COALESCE($4, os_platform),
             airgapped_mode = COALESCE($5, airgapped_mode),
             pending_deltas = COALESCE($6, pending_deltas),
             sync_latency_ms = COALESCE($7, sync_latency_ms),
             vault_cipher = COALESCE($8, vault_cipher),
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
          input.osPlatform ?? null,
          input.airgappedMode ?? null,
          input.pendingDeltas ?? null,
          input.syncLatencyMs ?? null,
          input.vaultCipher ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F39DesktopSyncSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_desktop_sync_sessions_f39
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
