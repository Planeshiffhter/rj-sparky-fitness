import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type CiQualityStatus =
  'passed' | 'failed' | 'degraded' | 'running' | 'cancelled';

export interface CiQualitySnapshotRecord {
  id: string;
  tenant_id: string;
  suite_name: string;
  commit_sha: string;
  branch: string;
  environment: string;
  status: CiQualityStatus;
  tests_passed: number;
  tests_failed: number;
  tests_skipped: number;
  p95_latency_ms: number;
  error_rate_pct: number;
  coverage_pct: number;
  contract_violations: number;
  regression_count: number;
  metrics: Record<string, unknown>;
  idempotency_key: string | null;
  request_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateCiQualitySnapshotInput {
  tenantId: string;
  suiteName: string;
  commitSha: string;
  branch?: string;
  environment?: string;
  status?: CiQualityStatus;
  testsPassed: number;
  testsFailed: number;
  testsSkipped?: number;
  p95LatencyMs?: number;
  errorRatePct?: number;
  coveragePct?: number;
  contractViolations?: number;
  regressionCount?: number;
  metrics?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

export interface UpdateCiQualitySnapshotInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: CiQualityStatus;
  testsPassed?: number;
  testsFailed?: number;
  testsSkipped?: number;
  p95LatencyMs?: number;
  errorRatePct?: number;
  coveragePct?: number;
  contractViolations?: number;
  regressionCount?: number;
  metrics?: Record<string, unknown>;
}

export interface CreateOrReplaySnapshotResult {
  record: CiQualitySnapshotRecord;
  replayed: boolean;
}

export class IdempotencyConflictError extends Error {
  public readonly code = 'IDEMPOTENCY_CONFLICT';

  public constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

const VALID_STATUSES = new Set<CiQualityStatus>([
  'passed',
  'failed',
  'degraded',
  'running',
  'cancelled',
]);

const SNAPSHOT_COLUMNS = `
  id,
  tenant_id,
  suite_name,
  commit_sha,
  branch,
  environment,
  status,
  tests_passed,
  tests_failed,
  tests_skipped,
  p95_latency_ms,
  error_rate_pct,
  coverage_pct,
  contract_violations,
  regression_count,
  metrics,
  idempotency_key,
  request_hash,
  version,
  created_at,
  updated_at,
  deleted_at
`;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function asNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asStatus(value: unknown): CiQualityStatus {
  if (
    typeof value === 'string' &&
    VALID_STATUSES.has(value as CiQualityStatus)
  ) {
    return value as CiQualityStatus;
  }
  return 'failed';
}

function mapSnapshotRow(row: Record<string, unknown>): CiQualitySnapshotRecord {
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    suite_name: asString(row.suite_name),
    commit_sha: asString(row.commit_sha),
    branch: asString(row.branch, 'main'),
    environment: asString(row.environment, 'ci'),
    status: asStatus(row.status),
    tests_passed: asNumber(row.tests_passed, 0),
    tests_failed: asNumber(row.tests_failed, 0),
    tests_skipped: asNumber(row.tests_skipped, 0),
    p95_latency_ms: asNumber(row.p95_latency_ms, 0),
    error_rate_pct: asNumber(row.error_rate_pct, 0),
    coverage_pct: asNumber(row.coverage_pct, 0),
    contract_violations: asNumber(row.contract_violations, 0),
    regression_count: asNumber(row.regression_count, 0),
    metrics: asRecord(row.metrics),
    idempotency_key: asNullableString(row.idempotency_key),
    request_hash: asString(row.request_hash),
    version: asNumber(row.version, 1),
    created_at: asIsoString(row.created_at),
    updated_at: asIsoString(row.updated_at),
    deleted_at: asNullableIsoString(row.deleted_at),
  };
}

export class F15CiQualityRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  private async withClient<T>(
    tenantId: string,
    fn: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await fn(client);
    } finally {
      client.release?.();
    }
  }

  public async createOrReplaySnapshot(
    input: CreateCiQualitySnapshotInput
  ): Promise<CreateOrReplaySnapshotResult> {
    const branch = input.branch?.trim() || 'main';
    const environment = input.environment?.trim() || 'ci';
    const testsPassed = input.testsPassed;
    const testsFailed = input.testsFailed;
    const testsSkipped = input.testsSkipped ?? 0;
    const p95LatencyMs = input.p95LatencyMs ?? 0;
    const errorRatePct = input.errorRatePct ?? 0;
    const coveragePct = input.coveragePct ?? 0;
    const contractViolations = input.contractViolations ?? 0;
    const regressionCount = input.regressionCount ?? 0;
    const metrics = input.metrics ?? {};
    const derivedStatus: CiQualityStatus =
      testsFailed > 0 ? 'failed' : (input.status ?? 'passed');
    const normalizedIdempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const requestHash = computeSha256Hex({
      tenantId: input.tenantId,
      suiteName: input.suiteName,
      commitSha: input.commitSha,
      branch,
      environment,
      status: derivedStatus,
      testsPassed,
      testsFailed,
      testsSkipped,
      p95LatencyMs,
      errorRatePct,
      coveragePct,
      contractViolations,
      regressionCount,
      metrics,
    });

    return this.withClient(input.tenantId, async (client) => {
      if (normalizedIdempotencyKey) {
        const existingResult = await client.query(
          `
            SELECT ${SNAPSHOT_COLUMNS}
            FROM public.r14_f15_ci_quality_snapshots
            WHERE tenant_id = $1
              AND idempotency_key = $2
              AND deleted_at IS NULL
            LIMIT 1
          `,
          [input.tenantId, normalizedIdempotencyKey]
        );
        const existingRow = existingResult.rows[0];
        if (existingRow) {
          const existingRecord = mapSnapshotRow(existingRow);
          if (
            existingRecord.request_hash &&
            existingRecord.request_hash !== requestHash
          ) {
            throw new IdempotencyConflictError(
              'Idempotency-Key already used with a different snapshot payload.'
            );
          }
          return { record: existingRecord, replayed: true };
        }
      }

      const id = randomUUID();
      const insertedResult = await client.query(
        `
          INSERT INTO public.r14_f15_ci_quality_snapshots (
            id,
            tenant_id,
            suite_name,
            commit_sha,
            branch,
            environment,
            status,
            tests_passed,
            tests_failed,
            tests_skipped,
            p95_latency_ms,
            error_rate_pct,
            coverage_pct,
            contract_violations,
            regression_count,
            metrics,
            idempotency_key,
            request_hash,
            version,
            created_at,
            updated_at,
            deleted_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
            $11, $12, $13, $14, $15, $16::jsonb, $17, $18, 1, NOW(), NOW(), NULL
          )
          RETURNING ${SNAPSHOT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.suiteName,
          input.commitSha,
          branch,
          environment,
          derivedStatus,
          testsPassed,
          testsFailed,
          testsSkipped,
          p95LatencyMs,
          errorRatePct,
          coveragePct,
          contractViolations,
          regressionCount,
          JSON.stringify(metrics),
          normalizedIdempotencyKey,
          requestHash,
        ]
      );

      const insertedRow = insertedResult.rows[0];
      if (!insertedRow) {
        throw new Error('Failed to persist CI quality snapshot.');
      }
      return { record: mapSnapshotRow(insertedRow), replayed: false };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<CiQualitySnapshotRecord[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${SNAPSHOT_COLUMNS}
          FROM public.r14_f15_ci_quality_snapshots
          WHERE tenant_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return result.rows.map(mapSnapshotRow);
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<CiQualitySnapshotRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${SNAPSHOT_COLUMNS}
          FROM public.r14_f15_ci_quality_snapshots
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [tenantId, id]
      );
      const row = result.rows[0];
      return row ? mapSnapshotRow(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateCiQualitySnapshotInput
  ): Promise<CiQualitySnapshotRecord | null> {
    const assignments: string[] = [];
    const params: unknown[] = [input.tenantId, input.id, input.expectedVersion];
    let idx = 4;

    const effectiveStatus: CiQualityStatus | undefined =
      input.testsFailed !== undefined && input.testsFailed > 0
        ? 'failed'
        : input.status;

    if (effectiveStatus !== undefined) {
      assignments.push(`status = $${idx}`);
      params.push(effectiveStatus);
      idx += 1;
    }
    if (input.testsPassed !== undefined) {
      assignments.push(`tests_passed = $${idx}`);
      params.push(input.testsPassed);
      idx += 1;
    }
    if (input.testsFailed !== undefined) {
      assignments.push(`tests_failed = $${idx}`);
      params.push(input.testsFailed);
      idx += 1;
    }
    if (input.testsSkipped !== undefined) {
      assignments.push(`tests_skipped = $${idx}`);
      params.push(input.testsSkipped);
      idx += 1;
    }
    if (input.p95LatencyMs !== undefined) {
      assignments.push(`p95_latency_ms = $${idx}`);
      params.push(input.p95LatencyMs);
      idx += 1;
    }
    if (input.errorRatePct !== undefined) {
      assignments.push(`error_rate_pct = $${idx}`);
      params.push(input.errorRatePct);
      idx += 1;
    }
    if (input.coveragePct !== undefined) {
      assignments.push(`coverage_pct = $${idx}`);
      params.push(input.coveragePct);
      idx += 1;
    }
    if (input.contractViolations !== undefined) {
      assignments.push(`contract_violations = $${idx}`);
      params.push(input.contractViolations);
      idx += 1;
    }
    if (input.regressionCount !== undefined) {
      assignments.push(`regression_count = $${idx}`);
      params.push(input.regressionCount);
      idx += 1;
    }
    if (input.metrics !== undefined) {
      assignments.push(`metrics = $${idx}::jsonb`);
      params.push(JSON.stringify(input.metrics));
    }

    if (assignments.length === 0) {
      return null;
    }

    assignments.push('version = version + 1');
    assignments.push('updated_at = NOW()');

    return this.withClient(input.tenantId, async (client) => {
      const result = await client.query(
        `
          UPDATE public.r14_f15_ci_quality_snapshots
          SET ${assignments.join(', ')}
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          RETURNING ${SNAPSHOT_COLUMNS}
        `,
        params
      );
      const row = result.rows[0];
      return row ? mapSnapshotRow(row) : null;
    });
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          UPDATE public.r14_f15_ci_quality_snapshots
          SET deleted_at = NOW(),
              updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          RETURNING id
        `,
        [tenantId, id]
      );
      return result.rows.length > 0;
    });
  }
}
