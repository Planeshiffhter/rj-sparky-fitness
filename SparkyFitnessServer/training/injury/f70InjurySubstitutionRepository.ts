import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F70_PLAN_CONTINUITY_SLA_PCT = 85;
export const F70_SEVERE_PAIN_THRESHOLD = 7;

export type F70SubstitutionStatus =
  'substituted' | 'refer_doctor' | 'sla_breach' | 'deleted';

export interface F70InjurySubstitutionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  affected_joint: string;
  pain_severity_score: number;
  original_exercise: string;
  substituted_exercise: string;
  plan_continuity_pct: number;
  non_diagnostic_acknowledged: boolean;
  doctor_referral_triggered: boolean;
  biomechanics_digest: string;
  status: F70SubstitutionStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateInjurySubstitutionInput {
  tenantId: string;
  idempotencyKey: string;
  affectedJoint: string;
  painSeverityScore: number;
  originalExercise: string;
  substitutedExercise: string;
  planContinuityPct: number;
  nonDiagnosticAcknowledged: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateInjurySubstitutionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  substitutedExercise?: string;
  planContinuityPct?: number;
  painSeverityScore?: number;
  status?: 'substituted' | 'refer_doctor' | 'sla_breach';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F70InjurySubstitutionRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateInjurySubstitutionInput): Promise<{
    item: F70InjurySubstitutionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_injury_substitutions_f70
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F70InjurySubstitutionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.plan_continuity_pct) >= F70_PLAN_CONTINUITY_SLA_PCT,
        };
      }

      const slaMet = input.planContinuityPct >= F70_PLAN_CONTINUITY_SLA_PCT;
      const doctorReferralTriggered =
        input.painSeverityScore >= F70_SEVERE_PAIN_THRESHOLD;
      const status: F70SubstitutionStatus = doctorReferralTriggered
        ? 'refer_doctor'
        : slaMet
          ? 'substituted'
          : 'sla_breach';

      const biomechanicsDigest = computeSha256Hex({
        tenantId: input.tenantId,
        affectedJoint: input.affectedJoint,
        painSeverityScore: input.painSeverityScore,
        originalExercise: input.originalExercise,
        substitutedExercise: input.substitutedExercise,
        planContinuityPct: input.planContinuityPct,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        biomechanicsDigest,
        doctorReferralTriggered,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_injury_substitutions_f70 (
           tenant_id, idempotency_key, affected_joint, pain_severity_score,
           original_exercise, substituted_exercise, plan_continuity_pct,
           non_diagnostic_acknowledged, doctor_referral_triggered,
           biomechanics_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.affectedJoint,
          input.painSeverityScore,
          input.originalExercise,
          input.substitutedExercise,
          input.planContinuityPct,
          input.nonDiagnosticAcknowledged,
          doctorReferralTriggered,
          biomechanicsDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F70InjurySubstitutionRow,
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
  ): Promise<F70InjurySubstitutionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_injury_substitutions_f70
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F70InjurySubstitutionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F70InjurySubstitutionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_injury_substitutions_f70
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F70InjurySubstitutionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateInjurySubstitutionInput
  ): Promise<F70InjurySubstitutionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const doctorReferralTriggered =
        input.painSeverityScore !== undefined
          ? input.painSeverityScore >= F70_SEVERE_PAIN_THRESHOLD
          : null;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        substitutedExercise: input.substitutedExercise ?? null,
        planContinuityPct: input.planContinuityPct ?? null,
        painSeverityScore: input.painSeverityScore ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_injury_substitutions_f70
         SET substituted_exercise = COALESCE($4, substituted_exercise),
             plan_continuity_pct = COALESCE($5, plan_continuity_pct),
             pain_severity_score = COALESCE($6, pain_severity_score),
             doctor_referral_triggered = COALESCE($7, doctor_referral_triggered),
             status = COALESCE($8, status),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.substitutedExercise ?? null,
          input.planContinuityPct ?? null,
          input.painSeverityScore ?? null,
          doctorReferralTriggered,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F70InjurySubstitutionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_injury_substitutions_f70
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
