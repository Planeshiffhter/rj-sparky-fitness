import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F72_EXPERIMENTS_PER_QTR_SLA = 20;
export const F72_MAX_DAILY_FREQ_CAP = 3;

export type F72ExperimentStatus =
  'running' | 'sla_breach' | 'paused' | 'deleted';

export interface F72RetentionExperimentRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  experiment_key: string;
  cohort_anonymized: boolean;
  global_frequency_cap_per_day: number;
  experiments_per_quarter: number;
  free_to_pro_lift_pct: number;
  experiment_digest: string;
  status: F72ExperimentStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateRetentionExperimentInput {
  tenantId: string;
  idempotencyKey: string;
  experimentKey: string;
  cohortAnonymized: boolean;
  globalFrequencyCapPerDay: number;
  experimentsPerQuarter: number;
  freeToProLiftPct: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateRetentionExperimentInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  globalFrequencyCapPerDay?: number;
  experimentsPerQuarter?: number;
  freeToProLiftPct?: number;
  status?: 'running' | 'sla_breach' | 'paused';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F72RetentionExperimentRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateRetentionExperimentInput): Promise<{
    item: F72RetentionExperimentRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_retention_experiments_f72
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F72RetentionExperimentRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.experiments_per_quarter) >= F72_EXPERIMENTS_PER_QTR_SLA,
        };
      }

      const slaMet = input.experimentsPerQuarter >= F72_EXPERIMENTS_PER_QTR_SLA;
      const status: F72ExperimentStatus = slaMet ? 'running' : 'sla_breach';
      const experimentDigest = computeSha256Hex({
        tenantId: input.tenantId,
        experimentKey: input.experimentKey,
        cohortAnonymized: input.cohortAnonymized,
        globalFrequencyCapPerDay: input.globalFrequencyCapPerDay,
        experimentsPerQuarter: input.experimentsPerQuarter,
        freeToProLiftPct: input.freeToProLiftPct,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        experimentDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_retention_experiments_f72 (
           tenant_id, idempotency_key, experiment_key, cohort_anonymized,
           global_frequency_cap_per_day, experiments_per_quarter,
           free_to_pro_lift_pct, experiment_digest, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.experimentKey,
          input.cohortAnonymized,
          input.globalFrequencyCapPerDay,
          input.experimentsPerQuarter,
          input.freeToProLiftPct,
          experimentDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F72RetentionExperimentRow,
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
  ): Promise<F72RetentionExperimentRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_retention_experiments_f72
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F72RetentionExperimentRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F72RetentionExperimentRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_retention_experiments_f72
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F72RetentionExperimentRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateRetentionExperimentInput
  ): Promise<F72RetentionExperimentRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        globalFrequencyCapPerDay: input.globalFrequencyCapPerDay ?? null,
        experimentsPerQuarter: input.experimentsPerQuarter ?? null,
        freeToProLiftPct: input.freeToProLiftPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_retention_experiments_f72
         SET global_frequency_cap_per_day = COALESCE($4, global_frequency_cap_per_day),
             experiments_per_quarter = COALESCE($5, experiments_per_quarter),
             free_to_pro_lift_pct = COALESCE($6, free_to_pro_lift_pct),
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
          input.globalFrequencyCapPerDay ?? null,
          input.experimentsPerQuarter ?? null,
          input.freeToProLiftPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F72RetentionExperimentRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_retention_experiments_f72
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
