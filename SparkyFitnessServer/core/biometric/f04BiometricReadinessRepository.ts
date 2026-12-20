import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import type { DbClientFactory, DbClientLike } from '../prod/batch1Runtime.js';

export type ReadinessBand = 'optimal' | 'moderate' | 'recovery_needed';

export interface BiometricReadinessRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  hrv_ms: number;
  resting_hr_bpm: number;
  sleep_hours: number;
  readiness_score: number;
  readiness_band: ReadinessBand;
  latency_ms: number;
  notes: string | null;
  idempotency_key: string | null;
  audit_checksum: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateBiometricReadinessInput {
  tenantId: string;
  actorId: string;
  hrvMs: number;
  restingHrBpm: number;
  sleepHours: number;
  readinessScore: number;
  readinessBand: ReadinessBand;
  latencyMs: number;
  notes: string | null;
  idempotencyKey: string | null;
  auditChecksum: string;
}

export interface UpdateBiometricReadinessInput {
  expectedVersion: number;
  hrvMs: number;
  restingHrBpm: number;
  sleepHours: number;
  readinessScore: number;
  readinessBand: ReadinessBand;
  latencyMs: number;
  notes: string | null;
  auditChecksum: string;
}

export type UpdateBiometricReadinessResult =
  'CONFLICT' | 'NOT_FOUND' | BiometricReadinessRow;

const SELECT_COLUMNS = `
  id,
  tenant_id,
  actor_id,
  hrv_ms,
  resting_hr_bpm,
  sleep_hours,
  readiness_score,
  readiness_band,
  latency_ms,
  notes,
  idempotency_key,
  audit_checksum,
  version,
  created_at,
  updated_at,
  deleted_at
`;

const defaultClientFactory: DbClientFactory = async (
  tenantId: string
): Promise<DbClientLike> => {
  const client = await getClient(tenantId);
  return client as unknown as DbClientLike;
};

export class F04BiometricReadinessRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory = clientFactory ?? defaultClientFactory;
  }

  private async withClient<T>(
    tenantId: string,
    work: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await work(client);
    } finally {
      client.release?.();
    }
  }

  public async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<BiometricReadinessRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f04_biometric_readiness
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const result = await client.query(sql, [tenantId, idempotencyKey]);
      const row = result.rows[0];
      return row ? (row as unknown as BiometricReadinessRow) : null;
    });
  }

  public async createScore(
    input: CreateBiometricReadinessInput
  ): Promise<BiometricReadinessRow> {
    return this.withClient(input.tenantId, async (client) => {
      const id = randomUUID();
      const sql = `
        INSERT INTO public.r14_f04_biometric_readiness (
          id,
          tenant_id,
          actor_id,
          hrv_ms,
          resting_hr_bpm,
          sleep_hours,
          readiness_score,
          readiness_band,
          latency_ms,
          notes,
          idempotency_key,
          audit_checksum,
          version
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1)
        RETURNING ${SELECT_COLUMNS}
      `;
      const result = await client.query(sql, [
        id,
        input.tenantId,
        input.actorId,
        input.hrvMs,
        input.restingHrBpm,
        input.sleepHours,
        input.readinessScore,
        input.readinessBand,
        input.latencyMs,
        input.notes,
        input.idempotencyKey,
        input.auditChecksum,
      ]);
      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to insert biometric readiness score.');
      }
      return row as unknown as BiometricReadinessRow;
    });
  }

  public async listScores(
    tenantId: string,
    limit = 50
  ): Promise<BiometricReadinessRow[]> {
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 200);
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f04_biometric_readiness
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
      `;
      const result = await client.query(sql, [tenantId, safeLimit]);
      return result.rows.map((r) => r as unknown as BiometricReadinessRow);
    });
  }

  public async getScoreById(
    tenantId: string,
    id: string
  ): Promise<BiometricReadinessRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f04_biometric_readiness
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const result = await client.query(sql, [id, tenantId]);
      const row = result.rows[0];
      return row ? (row as unknown as BiometricReadinessRow) : null;
    });
  }

  public async updateScore(
    tenantId: string,
    id: string,
    input: UpdateBiometricReadinessInput
  ): Promise<UpdateBiometricReadinessResult> {
    return this.withClient(tenantId, async (client) => {
      const updateSql = `
        UPDATE public.r14_f04_biometric_readiness
        SET
          hrv_ms = $1,
          resting_hr_bpm = $2,
          sleep_hours = $3,
          readiness_score = $4,
          readiness_band = $5,
          latency_ms = $6,
          notes = $7,
          audit_checksum = $8,
          version = version + 1,
          updated_at = NOW()
        WHERE id = $9
          AND tenant_id = $10
          AND version = $11
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;
      const updateResult = await client.query(updateSql, [
        input.hrvMs,
        input.restingHrBpm,
        input.sleepHours,
        input.readinessScore,
        input.readinessBand,
        input.latencyMs,
        input.notes,
        input.auditChecksum,
        id,
        tenantId,
        input.expectedVersion,
      ]);
      const updated = updateResult.rows[0];
      if (updated) {
        return updated as unknown as BiometricReadinessRow;
      }

      const existsSql = `
        SELECT id, version
        FROM public.r14_f04_biometric_readiness
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const existsResult = await client.query(existsSql, [id, tenantId]);
      if (existsResult.rows.length === 0) {
        return 'NOT_FOUND';
      }
      return 'CONFLICT';
    });
  }

  public async softDeleteScore(
    tenantId: string,
    id: string
  ): Promise<BiometricReadinessRow | null> {
    return this.withClient(tenantId, async (client) => {
      const sql = `
        UPDATE public.r14_f04_biometric_readiness
        SET
          deleted_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE id = $1
          AND tenant_id = $2
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
      `;
      const result = await client.query(sql, [id, tenantId]);
      const row = result.rows[0];
      return row ? (row as unknown as BiometricReadinessRow) : null;
    });
  }
}
