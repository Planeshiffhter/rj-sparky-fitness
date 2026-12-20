import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F46_PLANS_PER_WEEK_SLA = 2.5;

export function findAllergenOverlap(
  excludedAllergens: string[],
  planAllergens: string[]
): string[] {
  const excludedSet = new Set(
    excludedAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  const overlaps: string[] = [];
  for (const allergen of planAllergens) {
    const normalized = allergen.trim().toLowerCase();
    if (normalized && excludedSet.has(normalized)) {
      overlaps.push(normalized);
    }
  }
  return Array.from(new Set(overlaps));
}

export interface F46GroceryMealPlanRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  plan_title: string;
  weekly_budget_cents: number;
  estimated_cost_cents: number;
  target_protein_g: number;
  excluded_allergens_json: string[];
  plans_per_week_rate: number;
  prefs_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateGroceryMealPlanInput {
  tenantId: string;
  idempotencyKey: string;
  planTitle: string;
  weeklyBudgetCents: number;
  estimatedCostCents: number;
  targetProteinG: number;
  excludedAllergens: string[];
  plansPerWeekRate: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateGroceryMealPlanInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  estimatedCostCents?: number;
  plansPerWeekRate?: number;
  status?: 'optimized' | 'over_budget' | 'sla_breach';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F46GroceryMealRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateGroceryMealPlanInput): Promise<{
    item: F46GroceryMealPlanRow;
    idempotentReplay: boolean;
    slaMet: boolean;
    withinBudget: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_grocery_meal_plans_f46
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F46GroceryMealPlanRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.plans_per_week_rate) >= F46_PLANS_PER_WEEK_SLA,
          withinBudget: row.estimated_cost_cents <= row.weekly_budget_cents,
        };
      }

      const normalizedExcluded = Array.from(
        new Set(
          input.excludedAllergens
            .map((a) => a.trim().toLowerCase())
            .filter(Boolean)
        )
      ).sort();
      const withinBudget = input.estimatedCostCents <= input.weeklyBudgetCents;
      const slaMet = input.plansPerWeekRate >= F46_PLANS_PER_WEEK_SLA;
      const status = !withinBudget
        ? 'over_budget'
        : !slaMet
          ? 'sla_breach'
          : 'optimized';

      const prefsDigest = computeSha256Hex({
        tenantId: input.tenantId,
        weeklyBudgetCents: input.weeklyBudgetCents,
        targetProteinG: input.targetProteinG,
        excludedAllergens: normalizedExcluded,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        planTitle: input.planTitle,
        prefsDigest,
        estimatedCostCents: input.estimatedCostCents,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_grocery_meal_plans_f46 (
           tenant_id, idempotency_key, plan_title, weekly_budget_cents,
           estimated_cost_cents, target_protein_g, excluded_allergens_json,
           plans_per_week_rate, prefs_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.planTitle,
          input.weeklyBudgetCents,
          input.estimatedCostCents,
          input.targetProteinG,
          JSON.stringify(normalizedExcluded),
          input.plansPerWeekRate,
          prefsDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F46GroceryMealPlanRow,
        idempotentReplay: false,
        slaMet,
        withinBudget,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F46GroceryMealPlanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_grocery_meal_plans_f46
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F46GroceryMealPlanRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F46GroceryMealPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_grocery_meal_plans_f46
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F46GroceryMealPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateGroceryMealPlanInput
  ): Promise<F46GroceryMealPlanRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        estimatedCostCents: input.estimatedCostCents ?? null,
        plansPerWeekRate: input.plansPerWeekRate ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_grocery_meal_plans_f46
         SET estimated_cost_cents = COALESCE($4, estimated_cost_cents),
             plans_per_week_rate = COALESCE($5, plans_per_week_rate),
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
          input.estimatedCostCents ?? null,
          input.plansPerWeekRate ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F46GroceryMealPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_grocery_meal_plans_f46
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
