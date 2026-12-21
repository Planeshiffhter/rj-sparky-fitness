import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F75_FLUID_LOSS_ERROR_SLA_PCT = 10;

export interface F75HydrationSweatRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  ambient_temp_c: number;
  sweat_rate_l_per_hr: number;
  sodium_mg_per_hr: number;
  fluid_loss_error_pct: number;
  coarse_weather_loc_only: boolean;
  weigh_in_calibrated: boolean;
  model_digest: string;
  status: 'calibrated' | 'sla_breach' | 'archived' | 'deleted';
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHydrationSweatInput {
  tenantId: string;
  idempotencyKey: string;
  ambientTempC: number;
  sweatRateLPerHr: number;
  sodiumMgPerHr: number;
  fluidLossErrorPct: number;
  coarseWeatherLocOnly: boolean;
  weighInCalibrated: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHydrationSweatInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  fluidLossErrorPct?: number;
  sweatRateLPerHr?: number;
  sodiumMgPerHr?: number;
  status?: 'calibrated' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F75HydrationSweatRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateHydrationSweatInput): Promise<{
    item: F75HydrationSweatRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hydration_sweat_models_f75
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F75HydrationSweatRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.fluid_loss_error_pct) < F75_FLUID_LOSS_ERROR_SLA_PCT,
        };
      }

      const slaMet = input.fluidLossErrorPct < F75_FLUID_LOSS_ERROR_SLA_PCT;
      const status = slaMet ? 'calibrated' : 'sla_breach';
      const modelDigest = computeSha256Hex({
        tenantId: input.tenantId,
        ambientTempC: input.ambientTempC,
        sweatRateLPerHr: input.sweatRateLPerHr,
        sodiumMgPerHr: input.sodiumMgPerHr,
        fluidLossErrorPct: input.fluidLossErrorPct,
        coarseWeatherLocOnly: input.coarseWeatherLocOnly,
        weighInCalibrated: input.weighInCalibrated,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        modelDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_hydration_sweat_models_f75 (
           tenant_id, idempotency_key, ambient_temp_c, sweat_rate_l_per_hr,
           sodium_mg_per_hr, fluid_loss_error_pct, coarse_weather_loc_only,
           weigh_in_calibrated, model_digest, status, version, payload_json,
           audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.ambientTempC,
          input.sweatRateLPerHr,
          input.sodiumMgPerHr,
          input.fluidLossErrorPct,
          input.coarseWeatherLocOnly,
          input.weighInCalibrated,
          modelDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F75HydrationSweatRow,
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
  ): Promise<F75HydrationSweatRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hydration_sweat_models_f75
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F75HydrationSweatRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F75HydrationSweatRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hydration_sweat_models_f75
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F75HydrationSweatRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHydrationSweatInput
  ): Promise<F75HydrationSweatRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        fluidLossErrorPct: input.fluidLossErrorPct ?? null,
        sweatRateLPerHr: input.sweatRateLPerHr ?? null,
        sodiumMgPerHr: input.sodiumMgPerHr ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hydration_sweat_models_f75
         SET fluid_loss_error_pct = COALESCE($4, fluid_loss_error_pct),
             sweat_rate_l_per_hr = COALESCE($5, sweat_rate_l_per_hr),
             sodium_mg_per_hr = COALESCE($6, sodium_mg_per_hr),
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
          input.fluidLossErrorPct ?? null,
          input.sweatRateLPerHr ?? null,
          input.sodiumMgPerHr ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F75HydrationSweatRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hydration_sweat_models_f75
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
