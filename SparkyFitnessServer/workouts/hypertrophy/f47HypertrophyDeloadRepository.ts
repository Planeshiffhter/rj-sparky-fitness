import { createHash } from 'node:crypto';
import type {
  DbClientFactory,
  DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F47_PR_PROGRESSION_SLA_PCT = 18;
export const F47_INJURY_RISK_RPE_CAP = 7.5;
export const F47_AUTO_DELOAD_RPE_THRESHOLD = 9.0;
export const F47_AUTO_DELOAD_SETS_THRESHOLD = 24;
export const F47_AUTO_DELOAD_READINESS_THRESHOLD = 55;
export const F47_DEFAULT_READINESS_SCORE = 75;

export function computeSha256Hex(payload: unknown): string {
  const canonical =
    typeof payload === 'string' ? payload : JSON.stringify(payload);
  return createHash('sha256').update(canonical).digest('hex');
}

export function computeEpley1RmKg(weightKg: number, reps: number): number {
  const safeReps = Math.max(1, Math.round(reps));
  const raw = safeReps === 1 ? weightKg : weightKg * (1 + safeReps / 30);
  return Math.round(raw * 100) / 100;
}

export interface AutoDeloadEvaluation {
  autoDeloadTriggered: boolean;
  recommendedSets: number;
  status: 'progressing' | 'deloading' | 'sla_breach';
  slaMet: boolean;
}

export function evaluateHypertrophyDeload(params: {
  weeklySets: number;
  targetRpe: number;
  prProgressionPct: number;
  readinessScore?: number;
}): AutoDeloadEvaluation {
  const readiness = params.readinessScore ?? F47_DEFAULT_READINESS_SCORE;
  const autoDeloadTriggered =
    params.targetRpe >= F47_AUTO_DELOAD_RPE_THRESHOLD ||
    params.weeklySets >= F47_AUTO_DELOAD_SETS_THRESHOLD ||
    readiness < F47_AUTO_DELOAD_READINESS_THRESHOLD;

  const recommendedSets = autoDeloadTriggered
    ? Math.max(4, Math.round(params.weeklySets * 0.6))
    : params.weeklySets;

  const slaMet = params.prProgressionPct >= F47_PR_PROGRESSION_SLA_PCT;
  const status: 'progressing' | 'deloading' | 'sla_breach' = autoDeloadTriggered
    ? 'deloading'
    : !slaMet
      ? 'sla_breach'
      : 'progressing';

  return {
    autoDeloadTriggered,
    recommendedSets,
    status,
    slaMet,
  };
}

export interface F47HypertrophyDeloadRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  mesocycle_name: string;
  weekly_sets: number;
  estimated_1rm_kg: number;
  target_rpe: number;
  injury_risk_flag: boolean;
  auto_deload_triggered: boolean;
  pr_progression_pct: number;
  progression_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHypertrophyDeloadInput {
  tenantId: string;
  idempotencyKey: string;
  mesocycleName: string;
  weeklySets: number;
  estimated1rmKg: number;
  targetRpe: number;
  injuryRiskFlag: boolean;
  prProgressionPct: number;
  readinessScore: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHypertrophyDeloadInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  mesocycleName?: string;
  weeklySets?: number;
  estimated1rmKg?: number;
  targetRpe?: number;
  injuryRiskFlag?: boolean;
  prProgressionPct?: number;
  readinessScore?: number;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class PgHypertrophyDeloadRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateHypertrophyDeloadInput): Promise<{
    item: F47HypertrophyDeloadRow;
    idempotentReplay: boolean;
    recommendedSets: number;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F47HypertrophyDeloadRow;
        const storedRecommended = Number(
          row.payload_json?.recommended_sets ?? row.weekly_sets
        );
        return {
          item: row,
          idempotentReplay: true,
          recommendedSets: Number.isFinite(storedRecommended)
            ? storedRecommended
            : row.weekly_sets,
          slaMet: row.pr_progression_pct >= F47_PR_PROGRESSION_SLA_PCT,
        };
      }

      const evaluation = evaluateHypertrophyDeload({
        weeklySets: input.weeklySets,
        targetRpe: input.targetRpe,
        prProgressionPct: input.prProgressionPct,
        readinessScore: input.readinessScore,
      });

      const progressionDigest = computeSha256Hex({
        tenantId: input.tenantId,
        mesocycleName: input.mesocycleName,
        weeklySets: input.weeklySets,
        estimated1rmKg: input.estimated1rmKg,
        targetRpe: input.targetRpe,
        prProgressionPct: input.prProgressionPct,
        autoDeloadTriggered: evaluation.autoDeloadTriggered,
        recommendedSets: evaluation.recommendedSets,
      });

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        progressionDigest,
        status: evaluation.status,
        injuryRiskFlag: input.injuryRiskFlag,
      });

      const enrichedPayload: Record<string, unknown> = {
        ...input.payloadJson,
        readiness_score: input.readinessScore,
        recommended_sets: evaluation.recommendedSets,
      };

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_hypertrophy_deload_plans_f47 (
           tenant_id, idempotency_key, mesocycle_name, weekly_sets,
           estimated_1rm_kg, target_rpe, injury_risk_flag, auto_deload_triggered,
           pr_progression_pct, progression_digest, status, version, payload_json,
           audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.mesocycleName,
          input.weeklySets,
          input.estimated1rmKg,
          input.targetRpe,
          input.injuryRiskFlag,
          evaluation.autoDeloadTriggered,
          input.prProgressionPct,
          progressionDigest,
          evaluation.status,
          JSON.stringify(enrichedPayload),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F47HypertrophyDeloadRow,
        idempotentReplay: false,
        recommendedSets: evaluation.recommendedSets,
        slaMet: evaluation.slaMet,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F47HypertrophyDeloadRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F47HypertrophyDeloadRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F47HypertrophyDeloadRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F47HypertrophyDeloadRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHypertrophyDeloadInput
  ): Promise<F47HypertrophyDeloadRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const currentRes = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hypertrophy_deload_plans_f47
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.id, input.tenantId]
      );
      if (currentRes.rows.length === 0) {
        return null;
      }
      const current = currentRes.rows[0] as unknown as F47HypertrophyDeloadRow;
      const nextMesocycle = input.mesocycleName ?? current.mesocycle_name;
      const nextWeeklySets = input.weeklySets ?? current.weekly_sets;
      const nextEstimated1rm = input.estimated1rmKg ?? current.estimated_1rm_kg;
      const nextTargetRpe = input.targetRpe ?? current.target_rpe;
      const nextInjuryRisk = input.injuryRiskFlag ?? current.injury_risk_flag;
      const nextPrProgression =
        input.prProgressionPct ?? current.pr_progression_pct;
      const currentReadiness = Number(
        current.payload_json?.readiness_score ?? F47_DEFAULT_READINESS_SCORE
      );
      const nextReadiness =
        input.readinessScore ??
        (Number.isFinite(currentReadiness)
          ? currentReadiness
          : F47_DEFAULT_READINESS_SCORE);

      const evaluation = evaluateHypertrophyDeload({
        weeklySets: nextWeeklySets,
        targetRpe: nextTargetRpe,
        prProgressionPct: nextPrProgression,
        readinessScore: nextReadiness,
      });

      const progressionDigest = computeSha256Hex({
        tenantId: input.tenantId,
        mesocycleName: nextMesocycle,
        weeklySets: nextWeeklySets,
        estimated1rmKg: nextEstimated1rm,
        targetRpe: nextTargetRpe,
        prProgressionPct: nextPrProgression,
        autoDeloadTriggered: evaluation.autoDeloadTriggered,
        recommendedSets: evaluation.recommendedSets,
      });

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        progressionDigest,
        status: evaluation.status,
        injuryRiskFlag: nextInjuryRisk,
      });

      const nextPayload: Record<string, unknown> = {
        ...current.payload_json,
        readiness_score: nextReadiness,
        recommended_sets: evaluation.recommendedSets,
      };

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hypertrophy_deload_plans_f47
         SET mesocycle_name = $4,
             weekly_sets = $5,
             estimated_1rm_kg = $6,
             target_rpe = $7,
             injury_risk_flag = $8,
             auto_deload_triggered = $9,
             pr_progression_pct = $10,
             progression_digest = $11,
             status = $12,
             payload_json = $13::jsonb,
             audit_checksum = $14,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          nextMesocycle,
          nextWeeklySets,
          nextEstimated1rm,
          nextTargetRpe,
          nextInjuryRisk,
          evaluation.autoDeloadTriggered,
          nextPrProgression,
          progressionDigest,
          evaluation.status,
          JSON.stringify(nextPayload),
          auditChecksum,
        ]
      );

      return res.rows.length > 0
        ? (res.rows[0] as unknown as F47HypertrophyDeloadRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hypertrophy_deload_plans_f47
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
