import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export interface F11TelemetryWindowRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  service_name: string;
  window_start: string;
  window_end: string;
  request_count: number;
  error_count: number;
  p95_latency_ms: number;
  sampled_rate: number;
  anomaly_detected: boolean;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateTelemetryWindowInput {
  tenantId: string;
  idempotencyKey: string;
  serviceName: string;
  windowStart: string;
  windowEnd: string;
  requestCount: number;
  errorCount: number;
  p95LatencyMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateTelemetryWindowInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  requestCount?: number;
  errorCount?: number;
  p95LatencyMs?: number;
  status?: string;
}

export function computeAdaptiveSampleDecision(
  requestCount: number,
  errorCount: number,
  p95LatencyMs: number
): { sampledRate: number; anomalyDetected: boolean } {
  const errorRate = requestCount > 0 ? errorCount / requestCount : 0;
  const anomalyDetected =
    errorCount > 0 || errorRate >= 0.02 || p95LatencyMs >= 500;
  // Tail-based adaptive sampling preserves 100% of error and high-latency windows.
  const sampledRate = anomalyDetected ? 1.0 : requestCount > 1000 ? 0.1 : 0.25;
  return { sampledRate, anomalyDetected };
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F11TelemetrySloRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(
    input: CreateTelemetryWindowInput
  ): Promise<{ item: F11TelemetryWindowRow; idempotentReplay: boolean }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.r14_f11_telemetry_slo_windows
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F11TelemetryWindowRow,
          idempotentReplay: true,
        };
      }

      const { sampledRate, anomalyDetected } = computeAdaptiveSampleDecision(
        input.requestCount,
        input.errorCount,
        input.p95LatencyMs
      );
      const status = anomalyDetected ? 'degraded' : 'active';
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        serviceName: input.serviceName,
        requestCount: input.requestCount,
        errorCount: input.errorCount,
        p95LatencyMs: input.p95LatencyMs,
        sampledRate,
      });

      const inserted = await client.query(
        `INSERT INTO public.r14_f11_telemetry_slo_windows (
           tenant_id, idempotency_key, service_name, window_start, window_end,
           request_count, error_count, p95_latency_ms, sampled_rate, anomaly_detected,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.serviceName,
          input.windowStart,
          input.windowEnd,
          input.requestCount,
          input.errorCount,
          input.p95LatencyMs,
          sampledRate,
          anomalyDetected,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F11TelemetryWindowRow,
        idempotentReplay: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F11TelemetryWindowRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.r14_f11_telemetry_slo_windows
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F11TelemetryWindowRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F11TelemetryWindowRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.r14_f11_telemetry_slo_windows
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F11TelemetryWindowRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateTelemetryWindowInput
  ): Promise<F11TelemetryWindowRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        requestCount: input.requestCount ?? null,
        errorCount: input.errorCount ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.r14_f11_telemetry_slo_windows
         SET request_count = COALESCE($4, request_count),
             error_count = COALESCE($5, error_count),
             p95_latency_ms = COALESCE($6, p95_latency_ms),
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
          input.requestCount ?? null,
          input.errorCount ?? null,
          input.p95LatencyMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );

      return res.rows.length > 0
        ? (res.rows[0] as unknown as F11TelemetryWindowRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f11_telemetry_slo_windows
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
