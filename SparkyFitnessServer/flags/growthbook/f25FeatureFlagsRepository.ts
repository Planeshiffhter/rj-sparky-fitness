import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type F25AssignmentStatus = 'active' | 'paused' | 'archived' | 'deleted';

export interface F25ExperimentAssignmentRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  flag_key: string;
  subject_key: string;
  rollout_percentage: number;
  bucket_value: number;
  assigned_variant: string;
  eval_latency_us: number;
  status: F25AssignmentStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateExperimentAssignmentInput {
  tenantId: string;
  idempotencyKey: string;
  flagKey: string;
  subjectKey: string;
  rolloutPercentage: number;
  status?: Exclude<F25AssignmentStatus, 'deleted'>;
  payloadJson: Record<string, unknown>;
}

export interface UpdateExperimentAssignmentInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  rolloutPercentage?: number;
  status?: Exclude<F25AssignmentStatus, 'deleted'>;
  payloadJson?: Record<string, unknown>;
}

export const F25_EVAL_LATENCY_SLA_US = 2000;

export function computeStickyBucket(
  tenantId: string,
  flagKey: string,
  subjectKey: string
): number {
  const digest = computeSha256Hex(`${tenantId}:${flagKey}:${subjectKey}`);
  const parsed = Number.parseInt(digest.slice(0, 8), 16);
  return parsed % 10000;
}

export function evaluateVariant(
  bucketValue: number,
  rolloutPercentage: number
): 'treatment' | 'control' {
  const threshold = rolloutPercentage * 100;
  return bucketValue < threshold ? 'treatment' : 'control';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F25FeatureFlagsRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateExperimentAssignmentInput): Promise<{
    item: F25ExperimentAssignmentRow;
    idempotentReplay: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_experiment_assignments_f25
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F25ExperimentAssignmentRow,
          idempotentReplay: true,
        };
      }

      const startNs = process.hrtime.bigint();
      const bucketValue = computeStickyBucket(
        input.tenantId,
        input.flagKey,
        input.subjectKey
      );
      const assignedVariant = evaluateVariant(
        bucketValue,
        input.rolloutPercentage
      );
      const endNs = process.hrtime.bigint();
      const evalLatencyUs = Math.max(0, Number((endNs - startNs) / 1000n));
      const status = input.status ?? 'active';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        flagKey: input.flagKey,
        subjectKey: input.subjectKey,
        rolloutPercentage: input.rolloutPercentage,
        bucketValue,
        assignedVariant,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_experiment_assignments_f25 (
           tenant_id, idempotency_key, flag_key, subject_key,
           rollout_percentage, bucket_value, assigned_variant,
           eval_latency_us, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.flagKey,
          input.subjectKey,
          input.rolloutPercentage,
          bucketValue,
          assignedVariant,
          evalLatencyUs,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F25ExperimentAssignmentRow,
        idempotentReplay: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F25ExperimentAssignmentRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_experiment_assignments_f25
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F25ExperimentAssignmentRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F25ExperimentAssignmentRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_experiment_assignments_f25
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F25ExperimentAssignmentRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateExperimentAssignmentInput
  ): Promise<F25ExperimentAssignmentRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        rolloutPercentage: input.rolloutPercentage ?? null,
        status: input.status ?? null,
        payloadJson: input.payloadJson ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_experiment_assignments_f25
         SET rollout_percentage = COALESCE($4::int, rollout_percentage),
             assigned_variant = CASE
               WHEN $4::int IS NOT NULL THEN
                 CASE
                   WHEN bucket_value < ($4::int * 100) THEN 'treatment'
                   ELSE 'control'
                 END
               ELSE assigned_variant
             END,
             status = COALESCE($5, status),
             payload_json = COALESCE($6::jsonb, payload_json),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.rolloutPercentage ?? null,
          input.status ?? null,
          input.payloadJson ? JSON.stringify(input.payloadJson) : null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F25ExperimentAssignmentRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_experiment_assignments_f25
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
