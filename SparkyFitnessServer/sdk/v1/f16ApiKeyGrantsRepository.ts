import { randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export interface F16ApiKeyGrantRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  sdk_target: string;
  grant_name: string;
  key_hash: string;
  scopes: string[];
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateApiKeyGrantInput {
  tenantId: string;
  idempotencyKey: string;
  sdkTarget: string;
  grantName: string;
  scopes: string[];
  payloadJson: Record<string, unknown>;
}

export interface UpdateApiKeyGrantInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  grantName?: string;
  scopes?: string[];
  status?: string;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F16ApiKeyGrantsRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateApiKeyGrantInput): Promise<{
    item: F16ApiKeyGrantRow;
    idempotentReplay: boolean;
    issuedKeyPrefix: string;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.r14_f16_api_key_grants
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F16ApiKeyGrantRow;
        return {
          item: row,
          idempotentReplay: true,
          issuedKeyPrefix: `sf_v1_${row.key_hash.slice(0, 8)}`,
        };
      }

      const rawToken = `sf_v1_${randomBytes(24).toString('hex')}`;
      const keyHash = computeSha256Hex(rawToken);
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        sdkTarget: input.sdkTarget,
        grantName: input.grantName,
        keyHash,
        scopes: input.scopes,
      });

      const inserted = await client.query(
        `INSERT INTO public.r14_f16_api_key_grants (
           tenant_id, idempotency_key, sdk_target, grant_name, key_hash,
           scopes, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'active', 1, $7::jsonb, $8)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.sdkTarget,
          input.grantName,
          keyHash,
          JSON.stringify(input.scopes),
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F16ApiKeyGrantRow,
        idempotentReplay: false,
        issuedKeyPrefix: rawToken.slice(0, 14),
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F16ApiKeyGrantRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.r14_f16_api_key_grants
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F16ApiKeyGrantRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F16ApiKeyGrantRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.r14_f16_api_key_grants
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F16ApiKeyGrantRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateApiKeyGrantInput
  ): Promise<F16ApiKeyGrantRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        grantName: input.grantName ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.r14_f16_api_key_grants
         SET grant_name = COALESCE($4, grant_name),
             scopes = COALESCE($5::jsonb, scopes),
             status = COALESCE($6, status),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.grantName ?? null,
          input.scopes ? JSON.stringify(input.scopes) : null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F16ApiKeyGrantRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f16_api_key_grants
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
