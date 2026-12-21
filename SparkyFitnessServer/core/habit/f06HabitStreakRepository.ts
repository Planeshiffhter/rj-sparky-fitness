import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export interface F06HabitStreakRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  habit_name: string;
  category: string;
  current_streak: number;
  longest_streak: number;
  coaching_prompt: string;
  rrf_score: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHabitStreakInput {
  tenantId: string;
  idempotencyKey: string;
  habitName: string;
  category: string;
  currentStreak: number;
  longestStreak: number;
  coachingPrompt: string;
  rrfScore: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHabitStreakInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  habitName?: string;
  currentStreak?: number;
  longestStreak?: number;
  coachingPrompt?: string;
  status?: string;
}

export function computeRrfCoachingScore(
  currentStreak: number,
  longestStreak: number,
  adherenceRank = 1,
  recencyRank = 1
): number {
  const k = 60;
  const baseRrf =
    1 / (k + Math.max(1, adherenceRank)) + 1 / (k + Math.max(1, recencyRank));
  const momentumBoost =
    longestStreak > 0
      ? Math.min(1, currentStreak / Math.max(1, longestStreak))
      : 0;
  return Number((baseRrf * 100 + momentumBoost * 25).toFixed(4));
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F06HabitStreakRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(
    input: CreateHabitStreakInput
  ): Promise<{ item: F06HabitStreakRow; idempotentReplay: boolean }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.r14_f06_habit_streaks
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F06HabitStreakRow,
          idempotentReplay: true,
        };
      }

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        habitName: input.habitName,
        currentStreak: input.currentStreak,
        longestStreak: input.longestStreak,
        rrfScore: input.rrfScore,
      });

      const inserted = await client.query(
        `INSERT INTO public.r14_f06_habit_streaks (
           tenant_id, idempotency_key, habit_name, category,
           current_streak, longest_streak, coaching_prompt, rrf_score,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.habitName,
          input.category,
          input.currentStreak,
          input.longestStreak,
          input.coachingPrompt,
          input.rrfScore,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F06HabitStreakRow,
        idempotentReplay: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F06HabitStreakRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.r14_f06_habit_streaks
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY rrf_score DESC, created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F06HabitStreakRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F06HabitStreakRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.r14_f06_habit_streaks
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F06HabitStreakRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHabitStreakInput
  ): Promise<F06HabitStreakRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const newChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        habitName: input.habitName ?? null,
        currentStreak: input.currentStreak ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.r14_f06_habit_streaks
         SET habit_name = COALESCE($4, habit_name),
             current_streak = COALESCE($5, current_streak),
             longest_streak = GREATEST(longest_streak, COALESCE($6, COALESCE($5, longest_streak))),
             coaching_prompt = COALESCE($7, coaching_prompt),
             status = COALESCE($8, status),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.habitName ?? null,
          input.currentStreak ?? null,
          input.longestStreak ?? null,
          input.coachingPrompt ?? null,
          input.status ?? null,
          newChecksum,
        ]
      );

      return res.rows.length > 0
        ? (res.rows[0] as unknown as F06HabitStreakRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f06_habit_streaks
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
