import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F68_MONTHLY_USAGE_SLA = 3;

export type F68MenuMacroStatus =
  'recommended' | 'sla_breach' | 'archived' | 'deleted';

export interface F68MenuMacroRecRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  restaurant_label: string;
  top_dish_recommendation: string;
  monthly_usage_count: number;
  ephemeral_image_purged: boolean;
  r42_ingredient_fallback_used: boolean;
  r38_swap_suggested: boolean;
  menu_ocr_digest: string;
  status: F68MenuMacroStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateMenuMacroRecInput {
  tenantId: string;
  idempotencyKey: string;
  restaurantLabel: string;
  topDishRecommendation: string;
  monthlyUsageCount: number;
  ephemeralImagePurged: boolean;
  r42IngredientFallbackUsed: boolean;
  r38SwapSuggested: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateMenuMacroRecInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  topDishRecommendation?: string;
  monthlyUsageCount?: number;
  status?: 'recommended' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F68MenuMacroRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateMenuMacroRecInput): Promise<{
    item: F68MenuMacroRecRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_menu_macro_recs_f68
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F68MenuMacroRecRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.monthly_usage_count) >= F68_MONTHLY_USAGE_SLA,
        };
      }

      const slaMet = input.monthlyUsageCount >= F68_MONTHLY_USAGE_SLA;
      const status: F68MenuMacroStatus = slaMet ? 'recommended' : 'sla_breach';
      const menuOcrDigest = computeSha256Hex({
        tenantId: input.tenantId,
        restaurantLabel: input.restaurantLabel,
        topDishRecommendation: input.topDishRecommendation,
        r42IngredientFallbackUsed: input.r42IngredientFallbackUsed,
        r38SwapSuggested: input.r38SwapSuggested,
        ephemeralImagePurged: input.ephemeralImagePurged,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        menuOcrDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_menu_macro_recs_f68 (
           tenant_id, idempotency_key, restaurant_label, top_dish_recommendation,
           monthly_usage_count, ephemeral_image_purged,
           r42_ingredient_fallback_used, r38_swap_suggested,
           menu_ocr_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.restaurantLabel,
          input.topDishRecommendation,
          input.monthlyUsageCount,
          input.ephemeralImagePurged,
          input.r42IngredientFallbackUsed,
          input.r38SwapSuggested,
          menuOcrDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F68MenuMacroRecRow,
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
  ): Promise<F68MenuMacroRecRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_menu_macro_recs_f68
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F68MenuMacroRecRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F68MenuMacroRecRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_menu_macro_recs_f68
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F68MenuMacroRecRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateMenuMacroRecInput
  ): Promise<F68MenuMacroRecRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        topDishRecommendation: input.topDishRecommendation ?? null,
        monthlyUsageCount: input.monthlyUsageCount ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_menu_macro_recs_f68
         SET top_dish_recommendation = COALESCE($4, top_dish_recommendation),
             monthly_usage_count = COALESCE($5, monthly_usage_count),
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
          input.topDishRecommendation ?? null,
          input.monthlyUsageCount ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F68MenuMacroRecRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_menu_macro_recs_f68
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
