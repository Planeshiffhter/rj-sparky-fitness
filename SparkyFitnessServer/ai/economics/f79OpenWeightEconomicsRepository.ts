import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F79_QUARANTINED_MODELS = [
  'timesfm-3.0',
  'moirai-2.0',
  'llama-4-multimodal',
  'gemma-3',
  'medgemma',
] as const;

export const F79_MIN_GROSS_MARGIN_PCT = 95;
export const F79_MAX_UNIT_COST_USD = 0.06;

export type F79GpuTier = 'budget_l4' | 'balanced_a40' | 'enterprise_h100';
export type F79EconomicsStatus =
  'approved' | 'sla_breach' | 'quarantined' | 'deleted';

export interface F79OpenWeightEconomicsRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  model_id: string;
  weight_license: string;
  gpu_tier: F79GpuTier;
  cost_per_active_user_usd: number;
  gross_margin_pct: number;
  qwen3_guard_enabled: boolean;
  economics_digest: string;
  status: F79EconomicsStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateOpenWeightEconomicsInput {
  tenantId: string;
  idempotencyKey: string;
  modelId: string;
  weightLicense: string;
  gpuTier: F79GpuTier;
  costPerActiveUserUsd: number;
  grossMarginPct: number;
  qwen3GuardEnabled: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateOpenWeightEconomicsInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  costPerActiveUserUsd?: number;
  grossMarginPct?: number;
  gpuTier?: F79GpuTier;
  status?: 'approved' | 'sla_breach' | 'quarantined';
}

export function isF79EconomicsSlaMet(
  grossMarginPct: number,
  costPerActiveUserUsd: number
): boolean {
  return (
    Number(grossMarginPct) >= F79_MIN_GROSS_MARGIN_PCT &&
    Number(costPerActiveUserUsd) <= F79_MAX_UNIT_COST_USD
  );
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F79OpenWeightEconomicsRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateOpenWeightEconomicsInput): Promise<{
    item: F79OpenWeightEconomicsRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_openweight_economics_f79
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F79OpenWeightEconomicsRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isF79EconomicsSlaMet(
            row.gross_margin_pct,
            row.cost_per_active_user_usd
          ),
        };
      }

      const slaMet = isF79EconomicsSlaMet(
        input.grossMarginPct,
        input.costPerActiveUserUsd
      );
      const status: F79EconomicsStatus = slaMet ? 'approved' : 'sla_breach';
      const economicsDigest = computeSha256Hex({
        tenantId: input.tenantId,
        modelId: input.modelId,
        weightLicense: input.weightLicense,
        gpuTier: input.gpuTier,
        costPerActiveUserUsd: input.costPerActiveUserUsd,
        grossMarginPct: input.grossMarginPct,
        qwen3GuardEnabled: input.qwen3GuardEnabled,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        economicsDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_openweight_economics_f79 (
           tenant_id, idempotency_key, model_id, weight_license, gpu_tier,
           cost_per_active_user_usd, gross_margin_pct, qwen3_guard_enabled,
           economics_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.modelId,
          input.weightLicense,
          input.gpuTier,
          input.costPerActiveUserUsd,
          input.grossMarginPct,
          input.qwen3GuardEnabled,
          economicsDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F79OpenWeightEconomicsRow,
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
  ): Promise<F79OpenWeightEconomicsRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_openweight_economics_f79
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F79OpenWeightEconomicsRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F79OpenWeightEconomicsRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_openweight_economics_f79
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F79OpenWeightEconomicsRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateOpenWeightEconomicsInput
  ): Promise<F79OpenWeightEconomicsRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        costPerActiveUserUsd: input.costPerActiveUserUsd ?? null,
        grossMarginPct: input.grossMarginPct ?? null,
        gpuTier: input.gpuTier ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_openweight_economics_f79
         SET cost_per_active_user_usd = COALESCE($4, cost_per_active_user_usd),
             gross_margin_pct = COALESCE($5, gross_margin_pct),
             gpu_tier = COALESCE($6, gpu_tier),
             status = COALESCE($7, status),
             audit_checksum = $8,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.costPerActiveUserUsd ?? null,
          input.grossMarginPct ?? null,
          input.gpuTier ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F79OpenWeightEconomicsRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_openweight_economics_f79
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
