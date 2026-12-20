import { createHash } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F52_RETENTION_LIFT_SLA_PCT = 28;

export type CyclePhase = 'menstrual' | 'follicular' | 'ovulatory' | 'luteal';

export const F52_PHASE_INTENSITY_DEFAULTS: Record<CyclePhase, number> = {
  menstrual: 0.75,
  follicular: 1.05,
  ovulatory: 1.1,
  luteal: 0.85,
};

export function resolveIntensityMultiplier(
  cyclePhase: CyclePhase,
  override?: number
): number {
  if (override !== undefined) {
    return override;
  }
  return F52_PHASE_INTENSITY_DEFAULTS[cyclePhase];
}

export function computeCiphertextDigest(
  ciphertextB64: string,
  ivB64: string
): string {
  return createHash('sha256').update(`${ciphertextB64}:${ivB64}`).digest('hex');
}

export interface F52CycleSyncedPlanRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  cycle_phase: CyclePhase;
  intensity_multiplier: number;
  e2ee_cipher_algo: 'AES-256-GCM';
  ciphertext_digest: string;
  retention_lift_pct: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCycleSyncedPlanInput {
  tenantId: string;
  idempotencyKey: string;
  cyclePhase: CyclePhase;
  intensityMultiplier: number;
  e2eeCipherAlgo: 'AES-256-GCM';
  ciphertextDigest: string;
  retentionLiftPct: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateCycleSyncedPlanInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  cyclePhase?: CyclePhase;
  intensityMultiplier?: number;
  retentionLiftPct?: number;
  status?: 'synced' | 'sla_breach' | 'paused';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F52CycleSyncedRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateCycleSyncedPlanInput): Promise<{
    item: F52CycleSyncedPlanRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cycle_synced_plans_f52
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F52CycleSyncedPlanRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.retention_lift_pct) >= F52_RETENTION_LIFT_SLA_PCT,
        };
      }

      const slaMet = input.retentionLiftPct >= F52_RETENTION_LIFT_SLA_PCT;
      const status = slaMet ? 'synced' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        cyclePhase: input.cyclePhase,
        intensityMultiplier: input.intensityMultiplier,
        e2eeCipherAlgo: input.e2eeCipherAlgo,
        ciphertextDigest: input.ciphertextDigest,
        retentionLiftPct: input.retentionLiftPct,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_cycle_synced_plans_f52 (
           tenant_id, idempotency_key, cycle_phase, intensity_multiplier,
           e2ee_cipher_algo, ciphertext_digest, retention_lift_pct,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.cyclePhase,
          input.intensityMultiplier,
          input.e2eeCipherAlgo,
          input.ciphertextDigest,
          input.retentionLiftPct,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F52CycleSyncedPlanRow,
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
  ): Promise<F52CycleSyncedPlanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cycle_synced_plans_f52
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F52CycleSyncedPlanRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F52CycleSyncedPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cycle_synced_plans_f52
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F52CycleSyncedPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCycleSyncedPlanInput
  ): Promise<F52CycleSyncedPlanRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        cyclePhase: input.cyclePhase ?? null,
        intensityMultiplier: input.intensityMultiplier ?? null,
        retentionLiftPct: input.retentionLiftPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cycle_synced_plans_f52
         SET cycle_phase = COALESCE($4, cycle_phase),
             intensity_multiplier = COALESCE($5, intensity_multiplier),
             retention_lift_pct = COALESCE($6, retention_lift_pct),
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
          input.cyclePhase ?? null,
          input.intensityMultiplier ?? null,
          input.retentionLiftPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F52CycleSyncedPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cycle_synced_plans_f52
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
