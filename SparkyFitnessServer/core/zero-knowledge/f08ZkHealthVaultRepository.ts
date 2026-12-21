import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import type { DbClientFactory, DbClientLike } from '../prod/batch1Runtime.js';

export type F08VaultRecordCategory =
  | 'labs'
  | 'genomics'
  | 'medications'
  | 'clinical_notes'
  | 'biometrics'
  | 'other';

export type F08VaultEntryStatus = 'sealed' | 'rotated' | 'deleted';

export interface F08ZkHealthVaultRow {
  id: string;
  tenant_id: string;
  owner_actor_id: string;
  idempotency_key: string;
  record_label: string;
  record_category: F08VaultRecordCategory;
  ciphertext_b64: string;
  iv_b64: string;
  auth_tag_b64: string;
  key_version: number;
  capability_scope: string;
  audit_checksum: string;
  status: F08VaultEntryStatus;
  version: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateF08VaultEntryInput {
  tenantId: string;
  ownerActorId: string;
  idempotencyKey: string;
  recordLabel: string;
  recordCategory: F08VaultRecordCategory;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: number;
  capabilityScope: string;
  auditChecksum: string;
}

export interface CreateOrReplayF08VaultEntryResult {
  entry: F08ZkHealthVaultRow;
  replayed: boolean;
}

export interface UpdateF08VaultEntryInput {
  id: string;
  tenantId: string;
  expectedVersion: number;
  recordLabel?: string;
  recordCategory?: F08VaultRecordCategory;
  ciphertextB64?: string;
  ivB64?: string;
  authTagB64?: string;
  keyVersion?: number;
  capabilityScope?: string;
  status?: Exclude<F08VaultEntryStatus, 'deleted'>;
  auditChecksum: string;
}

export type UpdateF08VaultEntryResult =
  | { kind: 'UPDATED'; entry: F08ZkHealthVaultRow }
  | { kind: 'CONFLICT' }
  | { kind: 'NOT_FOUND' };

const VAULT_SELECT_COLUMNS = `
  id,
  tenant_id,
  owner_actor_id,
  idempotency_key,
  record_label,
  record_category,
  ciphertext_b64,
  iv_b64,
  auth_tag_b64,
  key_version,
  capability_scope,
  audit_checksum,
  status,
  version,
  deleted_at,
  created_at,
  updated_at
`;

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

function normalizeRow(raw: Record<string, unknown>): F08ZkHealthVaultRow {
  return {
    id: String(raw.id),
    tenant_id: String(raw.tenant_id),
    owner_actor_id: String(raw.owner_actor_id),
    idempotency_key: String(raw.idempotency_key),
    record_label: String(raw.record_label),
    record_category: String(raw.record_category) as F08VaultRecordCategory,
    ciphertext_b64: String(raw.ciphertext_b64),
    iv_b64: String(raw.iv_b64),
    auth_tag_b64: String(raw.auth_tag_b64),
    key_version: Number(raw.key_version),
    capability_scope: String(raw.capability_scope),
    audit_checksum: String(raw.audit_checksum),
    status: String(raw.status) as F08VaultEntryStatus,
    version: Number(raw.version),
    deleted_at:
      raw.deleted_at === null || raw.deleted_at === undefined
        ? null
        : toIsoString(raw.deleted_at),
    created_at: toIsoString(raw.created_at),
    updated_at: toIsoString(raw.updated_at),
  };
}

export class F08ZkHealthVaultRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  public async createOrReplayEntry(
    input: CreateF08VaultEntryInput
  ): Promise<CreateOrReplayF08VaultEntryResult> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existingRes = await client.query(
        `
        SELECT ${VAULT_SELECT_COLUMNS}
        FROM public.r14_f08_zk_health_vault
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.tenantId, input.idempotencyKey]
      );
      const existingRow = existingRes.rows[0];
      if (existingRow) {
        return {
          entry: normalizeRow(existingRow),
          replayed: true,
        };
      }

      const id = randomUUID();
      const insertRes = await client.query(
        `
        INSERT INTO public.r14_f08_zk_health_vault (
          id,
          tenant_id,
          owner_actor_id,
          idempotency_key,
          record_label,
          record_category,
          ciphertext_b64,
          iv_b64,
          auth_tag_b64,
          key_version,
          capability_scope,
          audit_checksum,
          status,
          version
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'sealed', 1
        )
        RETURNING ${VAULT_SELECT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.ownerActorId,
          input.idempotencyKey,
          input.recordLabel,
          input.recordCategory,
          input.ciphertextB64,
          input.ivB64,
          input.authTagB64,
          input.keyVersion,
          input.capabilityScope,
          input.auditChecksum,
        ]
      );
      const createdRow = insertRes.rows[0];
      if (!createdRow) {
        throw new Error('Failed to persist sealed health vault entry.');
      }
      return {
        entry: normalizeRow(createdRow),
        replayed: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F08ZkHealthVaultRow[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        SELECT ${VAULT_SELECT_COLUMNS}
        FROM public.r14_f08_zk_health_vault
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return res.rows.map(normalizeRow);
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F08ZkHealthVaultRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        SELECT ${VAULT_SELECT_COLUMNS}
        FROM public.r14_f08_zk_health_vault
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [id, tenantId]
      );
      const row = res.rows[0];
      return row ? normalizeRow(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateF08VaultEntryInput
  ): Promise<UpdateF08VaultEntryResult> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const updateRes = await client.query(
        `
        UPDATE public.r14_f08_zk_health_vault
        SET record_label = COALESCE($4, record_label),
            record_category = COALESCE($5, record_category),
            ciphertext_b64 = COALESCE($6, ciphertext_b64),
            iv_b64 = COALESCE($7, iv_b64),
            auth_tag_b64 = COALESCE($8, auth_tag_b64),
            key_version = COALESCE($9, key_version),
            capability_scope = COALESCE($10, capability_scope),
            status = COALESCE($11, status),
            audit_checksum = $12,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
          AND tenant_id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${VAULT_SELECT_COLUMNS}
        `,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.recordLabel ?? null,
          input.recordCategory ?? null,
          input.ciphertextB64 ?? null,
          input.ivB64 ?? null,
          input.authTagB64 ?? null,
          input.keyVersion ?? null,
          input.capabilityScope ?? null,
          input.status ?? null,
          input.auditChecksum,
        ]
      );

      const updatedRow = updateRes.rows[0];
      if (updatedRow) {
        return { kind: 'UPDATED', entry: normalizeRow(updatedRow) };
      }

      const existingRes = await client.query(
        `
        SELECT id, version
        FROM public.r14_f08_zk_health_vault
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.id, input.tenantId]
      );
      return existingRes.rows.length > 0
        ? { kind: 'CONFLICT' }
        : { kind: 'NOT_FOUND' };
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        UPDATE public.r14_f08_zk_health_vault
        SET deleted_at = NOW(),
            status = 'deleted',
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        RETURNING id
        `,
        [id, tenantId]
      );
      return res.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
