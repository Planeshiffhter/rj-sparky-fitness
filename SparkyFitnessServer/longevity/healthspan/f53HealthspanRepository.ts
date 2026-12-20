import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F53_MONTHLY_VIEW_RATE_SLA = 80;
export const F53_WELLNESS_DISCLAIMER = 'non_diagnostic_wellness_only' as const;

export interface F53HealthspanMetricsInput {
  vo2maxMlKgMin: number;
  hrvMs: number;
  sleepHours: number;
  strengthIndex: number;
}

export interface F53HealthspanComputed {
  healthspanScore: number;
  paceOfAging: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeHealthspanMetrics(
  input: F53HealthspanMetricsInput
): F53HealthspanComputed {
  const vo2Norm = clamp((input.vo2maxMlKgMin - 20) / 45, 0, 1);
  const hrvNorm = clamp(input.hrvMs / 100, 0, 1);
  const sleepNorm = clamp(1 - Math.abs(input.sleepHours - 8) / 4, 0, 1);
  const strengthNorm = clamp(input.strengthIndex / 100, 0, 1);

  const composite =
    0.35 * vo2Norm + 0.25 * hrvNorm + 0.2 * sleepNorm + 0.2 * strengthNorm;

  const healthspanScore = Math.round(clamp(composite * 100, 0, 100));
  const paceOfAging = Number(clamp(1.5 - composite, 0.5, 1.5).toFixed(2));

  return { healthspanScore, paceOfAging };
}

export interface F53HealthspanScoreRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  vo2max_ml_kg_min: number;
  hrv_ms: number;
  sleep_hours: number;
  strength_index: number;
  pace_of_aging: number;
  healthspan_score: number;
  monthly_view_rate_pct: number;
  peer_reviewed_formula_ref: string;
  wellness_disclaimer: 'non_diagnostic_wellness_only';
  longevity_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHealthspanScoreInput {
  tenantId: string;
  idempotencyKey: string;
  vo2maxMlKgMin: number;
  hrvMs: number;
  sleepHours: number;
  strengthIndex: number;
  monthlyViewRatePct: number;
  peerReviewedFormulaRef: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHealthspanScoreInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  vo2maxMlKgMin?: number;
  hrvMs?: number;
  sleepHours?: number;
  strengthIndex?: number;
  monthlyViewRatePct?: number;
  peerReviewedFormulaRef?: string;
  status?: 'computed' | 'sla_breach' | 'stale';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F53HealthspanRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateHealthspanScoreInput): Promise<{
    item: F53HealthspanScoreRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_healthspan_scores_f53
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F53HealthspanScoreRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.monthly_view_rate_pct) >= F53_MONTHLY_VIEW_RATE_SLA,
        };
      }

      const formulaRef = input.peerReviewedFormulaRef.trim();
      const { healthspanScore, paceOfAging } = computeHealthspanMetrics({
        vo2maxMlKgMin: input.vo2maxMlKgMin,
        hrvMs: input.hrvMs,
        sleepHours: input.sleepHours,
        strengthIndex: input.strengthIndex,
      });
      const slaMet = input.monthlyViewRatePct >= F53_MONTHLY_VIEW_RATE_SLA;
      const status = slaMet ? 'computed' : 'sla_breach';

      const longevityDigest = computeSha256Hex({
        tenantId: input.tenantId,
        vo2maxMlKgMin: input.vo2maxMlKgMin,
        hrvMs: input.hrvMs,
        sleepHours: input.sleepHours,
        strengthIndex: input.strengthIndex,
        paceOfAging,
        healthspanScore,
        peerReviewedFormulaRef: formulaRef,
        wellnessDisclaimer: F53_WELLNESS_DISCLAIMER,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        longevityDigest,
        monthlyViewRatePct: input.monthlyViewRatePct,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_healthspan_scores_f53 (
           tenant_id, idempotency_key, vo2max_ml_kg_min, hrv_ms, sleep_hours,
           strength_index, pace_of_aging, healthspan_score, monthly_view_rate_pct,
           peer_reviewed_formula_ref, wellness_disclaimer, longevity_digest,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 1, $14::jsonb, $15)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.vo2maxMlKgMin,
          input.hrvMs,
          input.sleepHours,
          input.strengthIndex,
          paceOfAging,
          healthspanScore,
          input.monthlyViewRatePct,
          formulaRef,
          F53_WELLNESS_DISCLAIMER,
          longevityDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F53HealthspanScoreRow,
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
  ): Promise<F53HealthspanScoreRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_healthspan_scores_f53
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F53HealthspanScoreRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F53HealthspanScoreRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_healthspan_scores_f53
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F53HealthspanScoreRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHealthspanScoreInput
  ): Promise<F53HealthspanScoreRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const currentRes = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_healthspan_scores_f53
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         LIMIT 1`,
        [input.id, input.tenantId, input.expectedVersion]
      );
      if (currentRes.rows.length === 0) {
        return null;
      }
      const current = currentRes.rows[0] as unknown as F53HealthspanScoreRow;
      const vo2maxMlKgMin =
        input.vo2maxMlKgMin ?? Number(current.vo2max_ml_kg_min);
      const hrvMs = input.hrvMs ?? Number(current.hrv_ms);
      const sleepHours = input.sleepHours ?? Number(current.sleep_hours);
      const strengthIndex =
        input.strengthIndex ?? Number(current.strength_index);
      const monthlyViewRatePct =
        input.monthlyViewRatePct ?? Number(current.monthly_view_rate_pct);
      const formulaRef =
        input.peerReviewedFormulaRef?.trim() ??
        current.peer_reviewed_formula_ref;

      const { healthspanScore, paceOfAging } = computeHealthspanMetrics({
        vo2maxMlKgMin,
        hrvMs,
        sleepHours,
        strengthIndex,
      });
      const derivedStatus =
        input.status ??
        (monthlyViewRatePct >= F53_MONTHLY_VIEW_RATE_SLA
          ? 'computed'
          : 'sla_breach');

      const longevityDigest = computeSha256Hex({
        tenantId: input.tenantId,
        vo2maxMlKgMin,
        hrvMs,
        sleepHours,
        strengthIndex,
        paceOfAging,
        healthspanScore,
        peerReviewedFormulaRef: formulaRef,
        wellnessDisclaimer: F53_WELLNESS_DISCLAIMER,
      });
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        longevityDigest,
        monthlyViewRatePct,
        status: derivedStatus,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_healthspan_scores_f53
         SET vo2max_ml_kg_min = $4,
             hrv_ms = $5,
             sleep_hours = $6,
             strength_index = $7,
             pace_of_aging = $8,
             healthspan_score = $9,
             monthly_view_rate_pct = $10,
             peer_reviewed_formula_ref = $11,
             wellness_disclaimer = $12,
             longevity_digest = $13,
             status = $14,
             audit_checksum = $15,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          vo2maxMlKgMin,
          hrvMs,
          sleepHours,
          strengthIndex,
          paceOfAging,
          healthspanScore,
          monthlyViewRatePct,
          formulaRef,
          F53_WELLNESS_DISCLAIMER,
          longevityDigest,
          derivedStatus,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F53HealthspanScoreRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_healthspan_scores_f53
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
