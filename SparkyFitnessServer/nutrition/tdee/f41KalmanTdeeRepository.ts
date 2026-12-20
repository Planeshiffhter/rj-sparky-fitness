import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F41_TDEE_ERROR_SLA_KCAL = 50;

export function runKalmanTdeeUpdate(params: {
  priorTdeeKcal: number;
  avgIntakeKcal: number;
  weightDeltaKg: number;
  windowDays: number;
  processVariance?: number;
  measurementVariance?: number;
}): { estimatedTdeeKcal: number; kalmanErrorKcal: number } {
  const days = Math.max(1, params.windowDays);
  // 1 kg body tissue ~ 7700 kcal energy equivalent
  const observedTdee =
    params.avgIntakeKcal - (params.weightDeltaKg * 7700) / days;
  const p = params.processVariance ?? 120;
  const r = params.measurementVariance ?? 280;
  const gain = p / (p + r);
  const posterior =
    params.priorTdeeKcal + gain * (observedTdee - params.priorTdeeKcal);
  const estimatedTdeeKcal = Math.max(800, Math.round(posterior));
  const kalmanErrorKcal = Math.round(
    Math.abs(observedTdee - posterior) * (1 - gain)
  );
  return { estimatedTdeeKcal, kalmanErrorKcal };
}

export interface F41KalmanTdeeRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  window_days: number;
  observed_weight_kg: number;
  avg_intake_kcal: number;
  estimated_tdee_kcal: number;
  kalman_error_kcal: number;
  interpolated_days: number;
  state_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateKalmanTdeeInput {
  tenantId: string;
  idempotencyKey: string;
  windowDays: number;
  observedWeightKg: number;
  priorTdeeKcal: number;
  avgIntakeKcal: number;
  weightDeltaKg: number;
  interpolatedDays: number;
  overrideKalmanErrorKcal?: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateKalmanTdeeInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  estimatedTdeeKcal?: number;
  kalmanErrorKcal?: number;
  status?: 'converged' | 'sla_breach' | 'interpolated';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F41KalmanTdeeRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateKalmanTdeeInput): Promise<{
    item: F41KalmanTdeeRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_kalman_tdee_estimates_f41
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F41KalmanTdeeRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.kalman_error_kcal < F41_TDEE_ERROR_SLA_KCAL,
        };
      }

      const calc = runKalmanTdeeUpdate({
        priorTdeeKcal: input.priorTdeeKcal,
        avgIntakeKcal: input.avgIntakeKcal,
        weightDeltaKg: input.weightDeltaKg,
        windowDays: input.windowDays,
      });
      const kalmanErrorKcal =
        input.overrideKalmanErrorKcal ?? calc.kalmanErrorKcal;
      const slaMet = kalmanErrorKcal < F41_TDEE_ERROR_SLA_KCAL;
      const status = !slaMet
        ? 'sla_breach'
        : input.interpolatedDays > 0
          ? 'interpolated'
          : 'converged';

      const stateDigest = computeSha256Hex({
        tenantId: input.tenantId,
        windowDays: input.windowDays,
        observedWeightKg: input.observedWeightKg,
        avgIntakeKcal: input.avgIntakeKcal,
        estimatedTdeeKcal: calc.estimatedTdeeKcal,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        stateDigest,
        kalmanErrorKcal,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_kalman_tdee_estimates_f41 (
           tenant_id, idempotency_key, window_days, observed_weight_kg,
           avg_intake_kcal, estimated_tdee_kcal, kalman_error_kcal,
           interpolated_days, state_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.windowDays,
          input.observedWeightKg,
          input.avgIntakeKcal,
          calc.estimatedTdeeKcal,
          kalmanErrorKcal,
          input.interpolatedDays,
          stateDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F41KalmanTdeeRow,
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
  ): Promise<F41KalmanTdeeRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_kalman_tdee_estimates_f41
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F41KalmanTdeeRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F41KalmanTdeeRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_kalman_tdee_estimates_f41
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F41KalmanTdeeRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateKalmanTdeeInput
  ): Promise<F41KalmanTdeeRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        estimatedTdeeKcal: input.estimatedTdeeKcal ?? null,
        kalmanErrorKcal: input.kalmanErrorKcal ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_kalman_tdee_estimates_f41
         SET estimated_tdee_kcal = COALESCE($4, estimated_tdee_kcal),
             kalman_error_kcal = COALESCE($5, kalman_error_kcal),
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
          input.estimatedTdeeKcal ?? null,
          input.kalmanErrorKcal ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F41KalmanTdeeRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_kalman_tdee_estimates_f41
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
