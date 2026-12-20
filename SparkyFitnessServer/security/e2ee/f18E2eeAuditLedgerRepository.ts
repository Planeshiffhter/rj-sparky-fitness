import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const AUDIT_LEDGER_TABLE = 'public.r14_f18_security_audit_ledger';
export const GENESIS_PREV_HASH = '0'.repeat(64);

export type AuditLedgerStatus =
  'sealed' | 'verified' | 'quarantined' | 'archived';

export interface E2eeAuditLedgerEntry {
  id: string;
  tenantId: string;
  actorId: string;
  vaultScope: string;
  action: string;
  keyVersion: string;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  prevHash: string;
  entryHash: string;
  idempotencyKey: string;
  status: AuditLedgerStatus;
  metadata: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface AppendAuditLedgerEntryInput {
  tenantId: string;
  actorId: string;
  vaultScope: string;
  action: string;
  keyVersion: string;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}

export interface AppendAuditLedgerEntryResult {
  entry: E2eeAuditLedgerEntry;
  replayed: boolean;
}

export interface UpdateAuditLedgerEntryInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: AuditLedgerStatus;
  metadata?: Record<string, unknown>;
}

export interface AuditEntryHashPayload {
  tenantId: string;
  actorId: string;
  vaultScope: string;
  action: string;
  keyVersion: string;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  prevHash: string;
  idempotencyKey: string;
}

export function computeAuditEntryHash(payload: AuditEntryHashPayload): string {
  return computeSha256Hex({
    tenantId: payload.tenantId,
    actorId: payload.actorId,
    vaultScope: payload.vaultScope,
    action: payload.action,
    keyVersion: payload.keyVersion,
    ciphertextB64: payload.ciphertextB64,
    ivB64: payload.ivB64,
    authTagB64: payload.authTagB64,
    prevHash: payload.prevHash,
    idempotencyKey: payload.idempotencyKey,
  });
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function asNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return asIsoString(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asStatus(value: unknown): AuditLedgerStatus {
  if (
    value === 'sealed' ||
    value === 'verified' ||
    value === 'quarantined' ||
    value === 'archived'
  ) {
    return value;
  }
  return 'sealed';
}

function asNumber(value: unknown, fallback = 1): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function mapLedgerRow(row: Record<string, unknown>): E2eeAuditLedgerEntry {
  return {
    id: asString(row.id),
    tenantId: asString(row.tenant_id),
    actorId: asString(row.actor_id),
    vaultScope: asString(row.vault_scope),
    action: asString(row.action),
    keyVersion: asString(row.key_version, 'v1'),
    ciphertextB64: asString(row.ciphertext_b64),
    ivB64: asString(row.iv_b64),
    authTagB64: asString(row.auth_tag_b64),
    prevHash: asString(row.prev_hash, GENESIS_PREV_HASH),
    entryHash: asString(row.entry_hash),
    idempotencyKey: asString(row.idempotency_key),
    status: asStatus(row.status),
    metadata: asRecord(row.metadata),
    version: asNumber(row.version, 1),
    createdAt: asIsoString(row.created_at),
    updatedAt: asIsoString(row.updated_at),
    deletedAt: asNullableIsoString(row.deleted_at),
  };
}

const defaultClientFactory: DbClientFactory = async (
  tenantId: string
): Promise<DbClientLike> => {
  const client = await getClient(tenantId);
  return client as unknown as DbClientLike;
};

export class F18E2eeAuditLedgerRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async appendOrReplayEntry(
    input: AppendAuditLedgerEntryInput
  ): Promise<AppendAuditLedgerEntryResult> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existingResult = await client.query(
        `
          SELECT
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version,
            created_at, updated_at, deleted_at
          FROM public.r14_f18_security_audit_ledger
          WHERE tenant_id = $1
            AND idempotency_key = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [input.tenantId, input.idempotencyKey]
      );

      if (existingResult.rows.length > 0) {
        return {
          entry: mapLedgerRow(existingResult.rows[0]),
          replayed: true,
        };
      }

      const latestResult = await client.query(
        `
          SELECT entry_hash
          FROM public.r14_f18_security_audit_ledger
          WHERE tenant_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 1
        `,
        [input.tenantId]
      );

      const prevHash =
        latestResult.rows.length > 0
          ? asString(latestResult.rows[0].entry_hash, GENESIS_PREV_HASH)
          : GENESIS_PREV_HASH;

      const entryHash = computeAuditEntryHash({
        tenantId: input.tenantId,
        actorId: input.actorId,
        vaultScope: input.vaultScope,
        action: input.action,
        keyVersion: input.keyVersion,
        ciphertextB64: input.ciphertextB64,
        ivB64: input.ivB64,
        authTagB64: input.authTagB64,
        prevHash,
        idempotencyKey: input.idempotencyKey,
      });

      const id = randomUUID();
      const metadataJson = JSON.stringify(input.metadata ?? {});

      const insertResult = await client.query(
        `
          INSERT INTO public.r14_f18_security_audit_ledger (
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version, created_at, updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, 'sealed', $13::jsonb, 1, NOW(), NOW()
          )
          RETURNING
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version,
            created_at, updated_at, deleted_at
        `,
        [
          id,
          input.tenantId,
          input.actorId,
          input.vaultScope,
          input.action,
          input.keyVersion,
          input.ciphertextB64,
          input.ivB64,
          input.authTagB64,
          prevHash,
          entryHash,
          input.idempotencyKey,
          metadataJson,
        ]
      );

      return {
        entry: mapLedgerRow(insertResult.rows[0]),
        replayed: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<E2eeAuditLedgerEntry[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
          SELECT
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version,
            created_at, updated_at, deleted_at
          FROM public.r14_f18_security_audit_ledger
          WHERE tenant_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return result.rows.map((row) => mapLedgerRow(row));
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<E2eeAuditLedgerEntry | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
          SELECT
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version,
            created_at, updated_at, deleted_at
          FROM public.r14_f18_security_audit_ledger
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [tenantId, id]
      );
      if (result.rows.length === 0) {
        return null;
      }
      return mapLedgerRow(result.rows[0]);
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateAuditLedgerEntryInput
  ): Promise<E2eeAuditLedgerEntry | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const result = await client.query(
        `
          UPDATE public.r14_f18_security_audit_ledger
          SET
            status = COALESCE($4, status),
            metadata = COALESCE($5::jsonb, metadata),
            version = version + 1,
            updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          RETURNING
            id, tenant_id, actor_id, vault_scope, action, key_version,
            ciphertext_b64, iv_b64, auth_tag_b64, prev_hash, entry_hash,
            idempotency_key, status, metadata, version,
            created_at, updated_at, deleted_at
        `,
        [
          input.tenantId,
          input.id,
          input.expectedVersion,
          input.status ?? null,
          input.metadata !== undefined ? JSON.stringify(input.metadata) : null,
        ]
      );
      if (result.rows.length === 0) {
        return null;
      }
      return mapLedgerRow(result.rows[0]);
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
          UPDATE public.r14_f18_security_audit_ledger
          SET
            deleted_at = NOW(),
            updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          RETURNING id
        `,
        [tenantId, id]
      );
      return result.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
