import { getClient } from '../../db/poolManager.js';
import type { DbClientFactory, DbClientLike } from '../prod/batch1Runtime.js';

export interface F01NutritionLogRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  barcode: string | null;
  meal_name: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateNutritionLogInput {
  tenantId: string;
  idempotencyKey: string;
  barcode: string | null;
  mealName: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  tokensConsumed: number;
  payloadJson: Record<string, unknown>;
  auditChecksum: string;
}

export interface UpdateNutritionLogInput {
  id: string;
  tenantId: string;
  expectedVersion: number;
  mealName?: string;
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  auditChecksum: string;
}

export type UpdateNutritionLogResult =
  | { kind: 'UPDATED'; row: F01NutritionLogRow }
  | { kind: 'CONFLICT' }
  | { kind: 'NOT_FOUND' };

export class F01NutritionRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string) =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  public async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    createDigest: string
  ): Promise<F01NutritionLogRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT id, tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
                status, version, payload_json, audit_checksum, deleted_at, created_at, updated_at
         FROM public.r14_f01_nutrition_logs
         WHERE tenant_id = $1 AND idempotency_key = $2 AND payload_json->>'createDigest'=$3 AND deleted_at IS NULL
         LIMIT 1`,
        [tenantId, idempotencyKey, createDigest]
      );
      const row = res.rows[0];
      return row ? (row as unknown as F01NutritionLogRow) : null;
    } finally {
      client.release?.();
    }
  }

  public async createLogWithLedger(
    input: CreateNutritionLogInput
  ): Promise<F01NutritionLogRow> {
    const client = await this.clientFactory(input.tenantId);
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `INSERT INTO public.r14_f01_nutrition_logs
           (tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
            status, version, payload_json, audit_checksum)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'logged', 1, $9::jsonb, $10)
         RETURNING id, tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
                   status, version, payload_json, audit_checksum, deleted_at, created_at, updated_at`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.barcode,
          input.mealName,
          input.calories,
          input.proteinG,
          input.carbsG,
          input.fatG,
          JSON.stringify({
            ...input.payloadJson,
            createDigest: input.auditChecksum,
          }),
          input.auditChecksum,
        ]
      );
      const row = res.rows[0] as unknown as F01NutritionLogRow;
      await client.query(
        `INSERT INTO public.r14_f01_usage_ledger (tenant_id, resource_id, tokens_consumed)
         VALUES ($1, $2, $3)`,
        [input.tenantId, row.id, input.tokensConsumed]
      );
      await client.query('COMMIT');
      return row;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release?.();
    }
  }

  public async listLogs(tenantId: string): Promise<F01NutritionLogRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT id, tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
                status, version, payload_json, audit_checksum, deleted_at, created_at, updated_at
         FROM public.r14_f01_nutrition_logs
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC`,
        [tenantId]
      );
      return res.rows as unknown as F01NutritionLogRow[];
    } finally {
      client.release?.();
    }
  }

  public async getLogById(
    tenantId: string,
    id: string
  ): Promise<F01NutritionLogRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT id, tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
                status, version, payload_json, audit_checksum, deleted_at, created_at, updated_at
         FROM public.r14_f01_nutrition_logs
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      const row = res.rows[0];
      return row ? (row as unknown as F01NutritionLogRow) : null;
    } finally {
      client.release?.();
    }
  }

  public async updateLog(
    input: UpdateNutritionLogInput
  ): Promise<UpdateNutritionLogResult> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT id, version FROM public.r14_f01_nutrition_logs
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.id, input.tenantId]
      );
      const found = existing.rows[0];
      if (!found) {
        return { kind: 'NOT_FOUND' };
      }
      if (Number(found.version) !== input.expectedVersion) {
        return { kind: 'CONFLICT' };
      }
      const res = await client.query(
        `UPDATE public.r14_f01_nutrition_logs
         SET meal_name = COALESCE($4, meal_name),
             calories = COALESCE($5, calories),
             protein_g = COALESCE($6, protein_g),
             carbs_g = COALESCE($7, carbs_g),
             fat_g = COALESCE($8, fat_g),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING id, tenant_id, idempotency_key, barcode, meal_name, calories, protein_g, carbs_g, fat_g,
                   status, version, payload_json, audit_checksum, deleted_at, created_at, updated_at`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.mealName ?? null,
          input.calories ?? null,
          input.proteinG ?? null,
          input.carbsG ?? null,
          input.fatG ?? null,
          input.auditChecksum,
        ]
      );
      const updated = res.rows[0];
      if (!updated) {
        return { kind: 'CONFLICT' };
      }
      return { kind: 'UPDATED', row: updated as unknown as F01NutritionLogRow };
    } finally {
      client.release?.();
    }
  }

  /**
   * Soft-deletes the nutrition log ONLY. Never decrements or deletes rows from
   * public.r14_f01_usage_ledger (immutable usage accounting invariant).
   */
  public async softDeleteLog(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f01_nutrition_logs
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

  public async getTotalUsageTokens(tenantId: string): Promise<number> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT COALESCE(SUM(tokens_consumed), 0) AS total_tokens
         FROM public.r14_f01_usage_ledger
         WHERE tenant_id = $1`,
        [tenantId]
      );
      return Number(res.rows[0]?.total_tokens ?? 0);
    } finally {
      client.release?.();
    }
  }
}
