import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F51_MIN_K_ANONYMITY_COHORT = 10;
export const F51_NRR_SLA_PCT = 125;

export interface F51HrWellnessRoiRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  org_unit_label: string;
  cohort_size: number;
  burnout_risk_index: number;
  projected_nrr_pct: number;
  estimated_roi_bps: number;
  aggregate_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHrWellnessRoiInput {
  tenantId: string;
  idempotencyKey: string;
  orgUnitLabel: string;
  cohortSize: number;
  burnoutRiskIndex: number;
  projectedNrrPct: number;
  estimatedRoiBps: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHrWellnessRoiInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  burnoutRiskIndex?: number;
  projectedNrrPct?: number;
  status?: 'published' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F51HrWellnessRoiRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateHrWellnessRoiInput): Promise<{
    item: F51HrWellnessRoiRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hr_wellness_roi_f51
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F51HrWellnessRoiRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.projected_nrr_pct) >= F51_NRR_SLA_PCT,
        };
      }

      const slaMet = input.projectedNrrPct >= F51_NRR_SLA_PCT;
      const status = slaMet ? 'published' : 'sla_breach';
      const aggregateDigest = computeSha256Hex({
        tenantId: input.tenantId,
        orgUnitLabel: input.orgUnitLabel,
        cohortSize: input.cohortSize,
        burnoutRiskIndex: input.burnoutRiskIndex,
        estimatedRoiBps: input.estimatedRoiBps,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        aggregateDigest,
        projectedNrrPct: input.projectedNrrPct,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_hr_wellness_roi_f51 (
           tenant_id, idempotency_key, org_unit_label, cohort_size,
           burnout_risk_index, projected_nrr_pct, estimated_roi_bps,
           aggregate_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.orgUnitLabel,
          input.cohortSize,
          input.burnoutRiskIndex,
          input.projectedNrrPct,
          input.estimatedRoiBps,
          aggregateDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F51HrWellnessRoiRow,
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
  ): Promise<F51HrWellnessRoiRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hr_wellness_roi_f51
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F51HrWellnessRoiRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F51HrWellnessRoiRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hr_wellness_roi_f51
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F51HrWellnessRoiRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHrWellnessRoiInput
  ): Promise<F51HrWellnessRoiRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        burnoutRiskIndex: input.burnoutRiskIndex ?? null,
        projectedNrrPct: input.projectedNrrPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hr_wellness_roi_f51
         SET burnout_risk_index = COALESCE($4, burnout_risk_index),
             projected_nrr_pct = COALESCE($5, projected_nrr_pct),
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
          input.burnoutRiskIndex ?? null,
          input.projectedNrrPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F51HrWellnessRoiRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hr_wellness_roi_f51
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
