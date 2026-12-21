import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F76_GYM_COUNT_SLA = 300;
export const F76_DEFAULT_MONTHLY_FEE_USD = 299;

export interface F76WhiteLabelGymRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  gym_brand_name: string;
  custom_domain: string;
  theme_primary_hex: string;
  r22_tenant_isolated: boolean;
  pwa_wrapper_enabled: boolean;
  active_white_label_gyms_count: number;
  monthly_fee_usd: number;
  brand_digest: string;
  domain_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWhiteLabelGymInput {
  tenantId: string;
  idempotencyKey: string;
  gymBrandName: string;
  customDomain: string;
  themePrimaryHex: string;
  r22TenantIsolated: boolean;
  pwaWrapperEnabled: boolean;
  activeWhiteLabelGymsCount: number;
  monthlyFeeUsd: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateWhiteLabelGymInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  themePrimaryHex?: string;
  activeWhiteLabelGymsCount?: number;
  status?: 'active' | 'sla_breach' | 'suspended';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F76WhiteLabelGymRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateWhiteLabelGymInput): Promise<{
    item: F76WhiteLabelGymRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_whitelabel_gyms_f76
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F76WhiteLabelGymRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.active_white_label_gyms_count) >= F76_GYM_COUNT_SLA,
        };
      }

      const slaMet = input.activeWhiteLabelGymsCount >= F76_GYM_COUNT_SLA;
      const status = slaMet ? 'active' : 'sla_breach';
      const brandDigest = computeSha256Hex({
        tenantId: input.tenantId,
        gymBrandName: input.gymBrandName,
        customDomain: input.customDomain,
        themePrimaryHex: input.themePrimaryHex,
      });
      const domainHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${input.customDomain}:${brandDigest}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        brandDigest,
        domainHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_whitelabel_gyms_f76 (
           tenant_id, idempotency_key, gym_brand_name, custom_domain,
           theme_primary_hex, r22_tenant_isolated, pwa_wrapper_enabled,
           active_white_label_gyms_count, monthly_fee_usd, brand_digest,
           domain_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13::jsonb, $14)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.gymBrandName,
          input.customDomain,
          input.themePrimaryHex,
          input.r22TenantIsolated,
          input.pwaWrapperEnabled,
          input.activeWhiteLabelGymsCount,
          input.monthlyFeeUsd,
          brandDigest,
          domainHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F76WhiteLabelGymRow,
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
  ): Promise<F76WhiteLabelGymRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_whitelabel_gyms_f76
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F76WhiteLabelGymRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F76WhiteLabelGymRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_whitelabel_gyms_f76
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F76WhiteLabelGymRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateWhiteLabelGymInput
  ): Promise<F76WhiteLabelGymRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        themePrimaryHex: input.themePrimaryHex ?? null,
        activeWhiteLabelGymsCount: input.activeWhiteLabelGymsCount ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_whitelabel_gyms_f76
         SET theme_primary_hex = COALESCE($4, theme_primary_hex),
             active_white_label_gyms_count = COALESCE($5, active_white_label_gyms_count),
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
          input.themePrimaryHex ?? null,
          input.activeWhiteLabelGymsCount ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F76WhiteLabelGymRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_whitelabel_gyms_f76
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
