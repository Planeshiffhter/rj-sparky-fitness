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
  diary?: { day: string; meal: string };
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
            diary: input.diary ?? null,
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
      if (input.diary) {
        const snapshot = await client.query(
          `INSERT INTO public.food_entries
        (user_id,meal_type_id,quantity,unit,entry_date,created_by_user_id,updated_by_user_id,food_name,serving_size,serving_unit,calories,protein,carbs,fat,source,source_id)
        SELECT $1, m.id, 1,'serving',$2::date,$1,$1,$3,1,'serving',$4,$5,$6,$7,'nutrition_logger',$8
        FROM public.meal_types m WHERE lower(m.name)=$9 AND (m.user_id=$1 OR m.user_id IS NULL) AND m.is_visible
        ORDER BY m.user_id NULLS LAST, m.id LIMIT 1 RETURNING id`,
          [
            input.tenantId,
            input.diary.day,
            input.mealName,
            input.calories,
            input.proteinG,
            input.carbsG,
            input.fatG,
            row.id,
            input.diary.meal,
          ]
        );
        if (!snapshot.rows.length) throw new Error('No accessible meal type');
      }
      await client.query('COMMIT');
      return row;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release?.();
    }
  }

  public async listProgress(tenantId: string) {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        'SELECT id,version,status,audit_checksum FROM public.r14_f01_nutrition_logs WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 100',
        [tenantId]
      );
      return result.rows;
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
      await client.query('BEGIN');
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
        const existing = await client.query(
          'SELECT id FROM public.r14_f01_nutrition_logs WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL',
          [input.id, input.tenantId]
        );
        await client.query('ROLLBACK');
        return existing.rows.length
          ? { kind: 'CONFLICT' }
          : { kind: 'NOT_FOUND' };
      }
      if ((updated.payload_json as Record<string, unknown>)?.diary) {
        const synced = await client.query(
          `UPDATE public.food_entries SET food_name=$3,calories=$4,protein=$5,carbs=$6,fat=$7,updated_by_user_id=$1
          WHERE user_id=$1 AND source='nutrition_logger' AND source_id=$2 RETURNING id`,
          [
            input.tenantId,
            input.id,
            updated.meal_name,
            updated.calories,
            updated.protein_g,
            updated.carbs_g,
            updated.fat_g,
          ]
        );
        if (synced.rows.length !== 1) {
          await client.query('ROLLBACK');
          return { kind: 'CONFLICT' };
        }
      }
      await client.query('COMMIT');
      return { kind: 'UPDATED', row: updated as unknown as F01NutritionLogRow };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release?.();
    }
  }

  /**
   * Removes any linked diary snapshot and soft-deletes the log. Never decrements or deletes rows from
   * public.r14_f01_usage_ledger (immutable usage accounting invariant).
   */
  public async softDeleteLog(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE public.r14_f01_nutrition_logs
         SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         RETURNING id,payload_json`,
        [id, tenantId]
      );
      if ((res.rows[0]?.payload_json as Record<string, unknown>)?.diary) {
        await client.query(
          "DELETE FROM public.food_entries WHERE user_id=$1 AND source='nutrition_logger' AND source_id=$2",
          [tenantId, id]
        );
      }
      await client.query('COMMIT');
      return res.rows.length > 0;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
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
