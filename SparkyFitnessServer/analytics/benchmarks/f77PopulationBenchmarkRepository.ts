import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F77_MAX_EPSILON_DP = 1.0;
export const F77_ENT_CONTRACTS_SLA = 10;

export type F77BenchmarkStatus =
  'published' | 'sla_breach' | 'budget_exhausted' | 'deleted';

export interface F77PopulationBenchmarkRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  cohort_segment: string;
  epsilon_dp_budget: number;
  opt_in_verified: boolean;
  active_ent_contracts_count: number;
  benchmark_metric_value: number;
  benchmark_digest: string;
  dp_proof_hmac: string;
  status: F77BenchmarkStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePopulationBenchmarkInput {
  tenantId: string;
  idempotencyKey: string;
  cohortSegment: string;
  epsilonDpBudget: number;
  optInVerified: boolean;
  activeEntContractsCount: number;
  benchmarkMetricValue: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdatePopulationBenchmarkInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  activeEntContractsCount?: number;
  benchmarkMetricValue?: number;
  status?: 'published' | 'sla_breach' | 'budget_exhausted';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F77PopulationBenchmarkRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreatePopulationBenchmarkInput): Promise<{
    item: F77PopulationBenchmarkRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_population_benchmarks_f77
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F77PopulationBenchmarkRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.active_ent_contracts_count) >= F77_ENT_CONTRACTS_SLA,
        };
      }

      const slaMet = input.activeEntContractsCount >= F77_ENT_CONTRACTS_SLA;
      const status: F77BenchmarkStatus =
        input.epsilonDpBudget > F77_MAX_EPSILON_DP
          ? 'budget_exhausted'
          : slaMet
            ? 'published'
            : 'sla_breach';
      const benchmarkDigest = computeSha256Hex({
        tenantId: input.tenantId,
        cohortSegment: input.cohortSegment,
        epsilonDpBudget: input.epsilonDpBudget,
        optInVerified: input.optInVerified,
        benchmarkMetricValue: input.benchmarkMetricValue,
      });
      const dpProofHmac = createHmac('sha256', input.signingSecret)
        .update(
          `${input.tenantId}:${benchmarkDigest}:${input.cohortSegment}:${input.epsilonDpBudget}`
        )
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        benchmarkDigest,
        dpProofHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_population_benchmarks_f77 (
           tenant_id, idempotency_key, cohort_segment, epsilon_dp_budget,
           opt_in_verified, active_ent_contracts_count, benchmark_metric_value,
           benchmark_digest, dp_proof_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.cohortSegment,
          input.epsilonDpBudget,
          input.optInVerified,
          input.activeEntContractsCount,
          input.benchmarkMetricValue,
          benchmarkDigest,
          dpProofHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F77PopulationBenchmarkRow,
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
  ): Promise<F77PopulationBenchmarkRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_population_benchmarks_f77
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F77PopulationBenchmarkRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F77PopulationBenchmarkRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_population_benchmarks_f77
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F77PopulationBenchmarkRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdatePopulationBenchmarkInput
  ): Promise<F77PopulationBenchmarkRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        activeEntContractsCount: input.activeEntContractsCount ?? null,
        benchmarkMetricValue: input.benchmarkMetricValue ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_population_benchmarks_f77
         SET active_ent_contracts_count = COALESCE($4, active_ent_contracts_count),
             benchmark_metric_value = COALESCE($5, benchmark_metric_value),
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
          input.activeEntContractsCount ?? null,
          input.benchmarkMetricValue ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F77PopulationBenchmarkRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_population_benchmarks_f77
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
