import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F43_WELLNESS_DISCLAIMER = 'non_medical_wellness_only';
export const F43_CALIBRATED_THRESHOLD = 60;

export type F43DeviceClass = 'ring' | 'watch' | 'strap' | 'phone';
export type F43ReadinessStatus = 'calibrated' | 'low_readiness' | 'deleted';

export function computeReadinessAndStrain(
  hrvMs: number,
  rhrBpm: number,
  sleepHours: number
): { readinessScore: number; strainScore: number } {
  const hrvComponent = (hrvMs / 80) * 50;
  const rhrComponent = ((100 - rhrBpm) / 50) * 25;
  const sleepComponent = (sleepHours / 8) * 25;

  const rawReadiness = hrvComponent + rhrComponent + sleepComponent;
  const readinessScore = Math.min(100, Math.max(0, Math.round(rawReadiness)));

  const rawStrain =
    21 - (readinessScore / 100) * 14 + Math.max(0, rhrBpm - 55) * 0.08;
  const clampedStrain = Math.min(21.0, Math.max(0, rawStrain));
  const strainScore = Math.round(clampedStrain * 10) / 10;

  return { readinessScore, strainScore };
}

export interface F43ReadinessStrainRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  device_class: string;
  hrv_ms: number;
  rhr_bpm: number;
  sleep_hours: number;
  readiness_score: number;
  strain_score: number;
  wellness_disclaimer: string;
  baseline_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateReadinessStrainInput {
  tenantId: string;
  idempotencyKey: string;
  deviceClass: F43DeviceClass;
  hrvMs: number;
  rhrBpm: number;
  sleepHours: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateReadinessStrainInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  deviceClass?: F43DeviceClass;
  hrvMs?: number;
  rhrBpm?: number;
  sleepHours?: number;
  status?: 'calibrated' | 'low_readiness';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F43ReadinessStrainRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateReadinessStrainInput): Promise<{
    item: F43ReadinessStrainRow;
    idempotentReplay: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_readiness_strain_scores_f43
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F43ReadinessStrainRow,
          idempotentReplay: true,
        };
      }

      const { readinessScore, strainScore } = computeReadinessAndStrain(
        input.hrvMs,
        input.rhrBpm,
        input.sleepHours
      );
      const status: Exclude<F43ReadinessStatus, 'deleted'> =
        readinessScore >= F43_CALIBRATED_THRESHOLD
          ? 'calibrated'
          : 'low_readiness';

      const baselineDigest = computeSha256Hex({
        deviceClass: input.deviceClass,
        hrvMs: input.hrvMs,
        rhrBpm: input.rhrBpm,
        sleepHours: input.sleepHours,
        readinessScore,
        strainScore,
        wellnessDisclaimer: F43_WELLNESS_DISCLAIMER,
        payloadJson: input.payloadJson,
      });

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        deviceClass: input.deviceClass,
        hrvMs: input.hrvMs,
        rhrBpm: input.rhrBpm,
        sleepHours: input.sleepHours,
        readinessScore,
        strainScore,
        wellnessDisclaimer: F43_WELLNESS_DISCLAIMER,
        baselineDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_readiness_strain_scores_f43 (
           tenant_id, idempotency_key, device_class, hrv_ms, rhr_bpm,
           sleep_hours, readiness_score, strain_score, wellness_disclaimer,
           baseline_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.deviceClass,
          input.hrvMs,
          input.rhrBpm,
          input.sleepHours,
          readinessScore,
          strainScore,
          F43_WELLNESS_DISCLAIMER,
          baselineDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F43ReadinessStrainRow,
        idempotentReplay: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F43ReadinessStrainRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_readiness_strain_scores_f43
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F43ReadinessStrainRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F43ReadinessStrainRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_readiness_strain_scores_f43
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F43ReadinessStrainRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateReadinessStrainInput
  ): Promise<F43ReadinessStrainRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      let nextReadiness: number | null = null;
      let nextStrain: number | null = null;
      let derivedStatus: 'calibrated' | 'low_readiness' | null =
        input.status ?? null;

      if (
        input.hrvMs !== undefined ||
        input.rhrBpm !== undefined ||
        input.sleepHours !== undefined
      ) {
        const currentRes = await client.query(
          `SELECT * FROM public.rj_sparky_fitness_readiness_strain_scores_f43
           WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
           LIMIT 1`,
          [input.id, input.tenantId]
        );
        if (currentRes.rows.length === 0) {
          return null;
        }
        const current = currentRes.rows[0] as unknown as F43ReadinessStrainRow;
        const computed = computeReadinessAndStrain(
          input.hrvMs ?? current.hrv_ms,
          input.rhrBpm ?? current.rhr_bpm,
          input.sleepHours ?? current.sleep_hours
        );
        nextReadiness = computed.readinessScore;
        nextStrain = computed.strainScore;
        if (derivedStatus === null) {
          derivedStatus =
            nextReadiness >= F43_CALIBRATED_THRESHOLD
              ? 'calibrated'
              : 'low_readiness';
        }
      }

      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        deviceClass: input.deviceClass ?? null,
        hrvMs: input.hrvMs ?? null,
        rhrBpm: input.rhrBpm ?? null,
        sleepHours: input.sleepHours ?? null,
        readinessScore: nextReadiness,
        strainScore: nextStrain,
        status: derivedStatus,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_readiness_strain_scores_f43
         SET device_class = COALESCE($4, device_class),
             hrv_ms = COALESCE($5, hrv_ms),
             rhr_bpm = COALESCE($6, rhr_bpm),
             sleep_hours = COALESCE($7, sleep_hours),
             readiness_score = COALESCE($8, readiness_score),
             strain_score = COALESCE($9, strain_score),
             status = COALESCE($10, status),
             audit_checksum = $11,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.deviceClass ?? null,
          input.hrvMs ?? null,
          input.rhrBpm ?? null,
          input.sleepHours ?? null,
          nextReadiness,
          nextStrain,
          derivedStatus,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F43ReadinessStrainRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_readiness_strain_scores_f43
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
