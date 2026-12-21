import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const PROPAGATION_SLA_MS = 50;
export const GENESIS_PREV_HASH = '0'.repeat(64);

export type F27IdpProtocol = 'saml' | 'oidc';

export interface F27EnterpriseScimSyncRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  idp_protocol: F27IdpProtocol;
  scim_group_external_id: string;
  rebac_tuples_json: Record<string, unknown>[];
  propagation_ms: number;
  prev_hash: string;
  entry_hash: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateScimSyncInput {
  tenantId: string;
  idempotencyKey: string;
  idpProtocol: F27IdpProtocol;
  scimGroupExternalId: string;
  rebacTuplesJson: Record<string, unknown>[];
  propagationMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateScimSyncInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  propagationMs?: number;
  status?: string;
}

export function computeEntryHash(input: {
  prevHash: string;
  tenantId: string;
  scimGroupExternalId: string;
  rebacTuples: Record<string, unknown>[];
  idpProtocol: F27IdpProtocol;
}): string {
  return computeSha256Hex({
    prevHash: input.prevHash,
    tenantId: input.tenantId,
    scimGroupExternalId: input.scimGroupExternalId,
    rebacTuples: input.rebacTuples,
    idpProtocol: input.idpProtocol,
  });
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F27EnterpriseScimRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateScimSyncInput): Promise<{
    item: F27EnterpriseScimSyncRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_enterprise_scim_sync_f27
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F27EnterpriseScimSyncRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.propagation_ms < PROPAGATION_SLA_MS,
        };
      }

      const prevRes = await client.query(
        `SELECT entry_hash FROM public.rj_sparky_fitness_enterprise_scim_sync_f27
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [input.tenantId]
      );
      const prevHash =
        prevRes.rows.length > 0
          ? String(
              (prevRes.rows[0] as unknown as { entry_hash: string }).entry_hash
            )
          : GENESIS_PREV_HASH;

      const slaMet = input.propagationMs < PROPAGATION_SLA_MS;
      const status = slaMet ? 'synced' : 'sla_breach';
      const entryHash = computeEntryHash({
        prevHash,
        tenantId: input.tenantId,
        scimGroupExternalId: input.scimGroupExternalId,
        rebacTuples: input.rebacTuplesJson,
        idpProtocol: input.idpProtocol,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        idpProtocol: input.idpProtocol,
        scimGroupExternalId: input.scimGroupExternalId,
        rebacTuplesJson: input.rebacTuplesJson,
        propagationMs: input.propagationMs,
        prevHash,
        entryHash,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_enterprise_scim_sync_f27 (
           tenant_id, idempotency_key, idp_protocol, scim_group_external_id,
           rebac_tuples_json, propagation_ms, prev_hash, entry_hash,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.idpProtocol,
          input.scimGroupExternalId,
          JSON.stringify(input.rebacTuplesJson),
          input.propagationMs,
          prevHash,
          entryHash,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F27EnterpriseScimSyncRow,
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
  ): Promise<F27EnterpriseScimSyncRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_enterprise_scim_sync_f27
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F27EnterpriseScimSyncRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F27EnterpriseScimSyncRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_enterprise_scim_sync_f27
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F27EnterpriseScimSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateScimSyncInput
  ): Promise<F27EnterpriseScimSyncRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        propagationMs: input.propagationMs ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_enterprise_scim_sync_f27
         SET propagation_ms = COALESCE($4, propagation_ms),
             status = COALESCE($5, status),
             audit_checksum = $6,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.propagationMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F27EnterpriseScimSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_enterprise_scim_sync_f27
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
