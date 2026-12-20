import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F69_PROTEIN_FLOOR_G_PER_KG = 1.6;

export type F69GuardStatus =
  'compliant' | 'protein_alert' | 'archived' | 'deleted';

export interface F69Glp1ProteinGuardRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  protein_g_per_kg: number;
  resistance_sessions_per_week: number;
  non_prescribing_wellness_only: boolean;
  r38_low_appetite_meals_enabled: boolean;
  guard_digest: string;
  compliance_hmac: string;
  status: F69GuardStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateGlp1ProteinGuardInput {
  tenantId: string;
  idempotencyKey: string;
  proteinGPerKg: number;
  resistanceSessionsPerWeek: number;
  nonPrescribingWellnessOnly: boolean;
  r38LowAppetiteMealsEnabled: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateGlp1ProteinGuardInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  proteinGPerKg?: number;
  resistanceSessionsPerWeek?: number;
  r38LowAppetiteMealsEnabled?: boolean;
  status?: 'compliant' | 'protein_alert' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F69Glp1ProteinGuardRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateGlp1ProteinGuardInput): Promise<{
    item: F69Glp1ProteinGuardRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_glp1_protein_guard_f69
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F69Glp1ProteinGuardRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.protein_g_per_kg) > F69_PROTEIN_FLOOR_G_PER_KG,
        };
      }

      const slaMet = input.proteinGPerKg > F69_PROTEIN_FLOOR_G_PER_KG;
      const status: F69GuardStatus = slaMet ? 'compliant' : 'protein_alert';
      const guardDigest = computeSha256Hex({
        tenantId: input.tenantId,
        proteinGPerKg: input.proteinGPerKg,
        resistanceSessionsPerWeek: input.resistanceSessionsPerWeek,
        nonPrescribingWellnessOnly: input.nonPrescribingWellnessOnly,
        r38LowAppetiteMealsEnabled: input.r38LowAppetiteMealsEnabled,
      });
      const complianceHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${guardDigest}:${status}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        guardDigest,
        complianceHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_glp1_protein_guard_f69 (
           tenant_id, idempotency_key, protein_g_per_kg,
           resistance_sessions_per_week, non_prescribing_wellness_only,
           r38_low_appetite_meals_enabled, guard_digest, compliance_hmac,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.proteinGPerKg,
          input.resistanceSessionsPerWeek,
          input.nonPrescribingWellnessOnly,
          input.r38LowAppetiteMealsEnabled,
          guardDigest,
          complianceHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F69Glp1ProteinGuardRow,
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
  ): Promise<F69Glp1ProteinGuardRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_glp1_protein_guard_f69
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F69Glp1ProteinGuardRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F69Glp1ProteinGuardRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_glp1_protein_guard_f69
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F69Glp1ProteinGuardRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateGlp1ProteinGuardInput
  ): Promise<F69Glp1ProteinGuardRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        proteinGPerKg: input.proteinGPerKg ?? null,
        resistanceSessionsPerWeek: input.resistanceSessionsPerWeek ?? null,
        r38LowAppetiteMealsEnabled: input.r38LowAppetiteMealsEnabled ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_glp1_protein_guard_f69
         SET protein_g_per_kg = COALESCE($4, protein_g_per_kg),
             resistance_sessions_per_week = COALESCE($5, resistance_sessions_per_week),
             r38_low_appetite_meals_enabled = COALESCE($6, r38_low_appetite_meals_enabled),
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
          input.proteinGPerKg ?? null,
          input.resistanceSessionsPerWeek ?? null,
          input.r38LowAppetiteMealsEnabled ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F69Glp1ProteinGuardRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_glp1_protein_guard_f69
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
