import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export interface F21PerfBenchmarkRunRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  route_key: string;
  singleflight_key: string;
  baseline_p95_ms: number;
  observed_p95_ms: number;
  cache_ttl_sec: number;
  cache_etag: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePerfBenchmarkInput {
  tenantId: string;
  idempotencyKey: string;
  routeKey: string;
  singleflightKey: string;
  baselineP95Ms: number;
  observedP95Ms: number;
  cacheTtlSec: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdatePerfBenchmarkInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  observedP95Ms?: number;
  cacheTtlSec?: number;
  status?: string;
}

export function computeLatencyReductionPct(
  baselineP95Ms: number,
  observedP95Ms: number
): number {
  if (baselineP95Ms <= 0) return 0;
  return (
    Math.round(((baselineP95Ms - observedP95Ms) / baselineP95Ms) * 10000) / 100
  );
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F21EdgeCachingRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreatePerfBenchmarkInput): Promise<{
    item: F21PerfBenchmarkRunRow;
    idempotentReplay: boolean;
    latencyReductionPct: number;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_perf_benchmark_runs_f21
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F21PerfBenchmarkRunRow;
        const pct = computeLatencyReductionPct(
          row.baseline_p95_ms,
          row.observed_p95_ms
        );
        return {
          item: row,
          idempotentReplay: true,
          latencyReductionPct: pct,
          slaMet: pct >= 40,
        };
      }

      const reductionPct = computeLatencyReductionPct(
        input.baselineP95Ms,
        input.observedP95Ms
      );
      const slaMet = reductionPct >= 40;
      const status = slaMet ? 'optimal' : 'sla_breach';
      const cacheEtag = computeSha256Hex({
        tenantId: input.tenantId,
        routeKey: input.routeKey,
        singleflightKey: input.singleflightKey,
        cacheTtlSec: input.cacheTtlSec,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        routeKey: input.routeKey,
        singleflightKey: input.singleflightKey,
        baselineP95Ms: input.baselineP95Ms,
        observedP95Ms: input.observedP95Ms,
        cacheEtag,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_perf_benchmark_runs_f21 (
           tenant_id, idempotency_key, route_key, singleflight_key,
           baseline_p95_ms, observed_p95_ms, cache_ttl_sec, cache_etag,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.routeKey,
          input.singleflightKey,
          input.baselineP95Ms,
          input.observedP95Ms,
          input.cacheTtlSec,
          cacheEtag,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F21PerfBenchmarkRunRow,
        idempotentReplay: false,
        latencyReductionPct: reductionPct,
        slaMet,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F21PerfBenchmarkRunRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_perf_benchmark_runs_f21
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F21PerfBenchmarkRunRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F21PerfBenchmarkRunRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_perf_benchmark_runs_f21
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F21PerfBenchmarkRunRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdatePerfBenchmarkInput
  ): Promise<F21PerfBenchmarkRunRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        observedP95Ms: input.observedP95Ms ?? null,
        cacheTtlSec: input.cacheTtlSec ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_perf_benchmark_runs_f21
         SET observed_p95_ms = COALESCE($4, observed_p95_ms),
             cache_ttl_sec = COALESCE($5, cache_ttl_sec),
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
          input.observedP95Ms ?? null,
          input.cacheTtlSec ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F21PerfBenchmarkRunRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_perf_benchmark_runs_f21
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
