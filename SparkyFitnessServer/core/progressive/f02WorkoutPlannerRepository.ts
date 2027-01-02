import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../prod/batch1Runtime.js';

export interface PlanExerciseInput {
  exercise_key: string;
  exercise_name: string;
  target_sets: number;
  target_reps: number;
  base_weight_kg: number;
  progression_step_kg?: number;
  sort_order?: number;
}

export interface ExerciseDependency {
  from: string;
  to: string;
}

export interface PlanExerciseRow {
  id: string;
  plan_id: string;
  tenant_id: string;
  exercise_key: string;
  exercise_name: string;
  target_sets: number;
  target_reps: number;
  base_weight_kg: number;
  progression_step_kg: number;
  sort_order: number;
  created_at: string;
}

export interface WorkoutPlanRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  plan_name: string;
  progression_pct: number;
  status: string;
  version: number;
  idempotency_key: string | null;
  audit_checksum: string;
  dependencies: ExerciseDependency[];
  exercises: PlanExerciseRow[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateWorkoutPlanInput {
  id?: string;
  tenantId: string;
  actorId: string;
  planName: string;
  progressionPct: number;
  exercises: PlanExerciseInput[];
  dependencies: ExerciseDependency[];
  idempotencyKey: string | null;
  auditChecksum: string;
}

export interface UpdateWorkoutPlanInput {
  planId: string;
  tenantId: string;
  expectedVersion: number;
  planName?: string;
  progressionPct?: number;
  status?: string;
  dependencies?: ExerciseDependency[];
  exercises?: PlanExerciseInput[];
  auditChecksum: string;
}

export interface DeletePlanCascadeResult {
  deleted: boolean;
  deletedExercisesCount: number;
}

interface RawPlanRecord {
  id: string;
  tenant_id: string;
  actor_id: string;
  plan_name: string;
  progression_pct: number | string;
  status: string;
  version: number | string;
  idempotency_key: string | null;
  audit_checksum: string;
  dependencies: unknown;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at: string | Date | null;
}

interface RawExerciseRecord {
  id: string;
  plan_id: string;
  tenant_id: string;
  exercise_key: string;
  exercise_name: string;
  target_sets: number | string;
  target_reps: number | string;
  base_weight_kg: number | string;
  progression_step_kg: number | string;
  sort_order: number | string;
  created_at: string | Date;
}

const defaultClientFactory: DbClientFactory = async (tenantId: string) => {
  const client = await getClient(tenantId);
  return client as unknown as DbClientLike;
};

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function parseDependencies(raw: unknown): ExerciseDependency[] {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(candidate)) {
    return [];
  }
  const result: ExerciseDependency[] = [];
  for (const item of candidate) {
    if (
      item &&
      typeof item === 'object' &&
      'from' in item &&
      'to' in item &&
      typeof (item as Record<string, unknown>).from === 'string' &&
      typeof (item as Record<string, unknown>).to === 'string'
    ) {
      result.push({
        from: (item as Record<string, string>).from,
        to: (item as Record<string, string>).to,
      });
    }
  }
  return result;
}

function normalizeExerciseRow(raw: Record<string, unknown>): PlanExerciseRow {
  const rec = raw as unknown as RawExerciseRecord;
  return {
    id: String(rec.id),
    plan_id: String(rec.plan_id),
    tenant_id: String(rec.tenant_id),
    exercise_key: String(rec.exercise_key),
    exercise_name: String(rec.exercise_name),
    target_sets: Number(rec.target_sets),
    target_reps: Number(rec.target_reps),
    base_weight_kg: Number(rec.base_weight_kg),
    progression_step_kg: Number(rec.progression_step_kg),
    sort_order: Number(rec.sort_order),
    created_at: toIsoString(rec.created_at),
  };
}

function normalizePlanRow(
  raw: Record<string, unknown>,
  exercises: PlanExerciseRow[]
): WorkoutPlanRow {
  const rec = raw as unknown as RawPlanRecord;
  return {
    id: String(rec.id),
    tenant_id: String(rec.tenant_id),
    actor_id: String(rec.actor_id),
    plan_name: String(rec.plan_name),
    progression_pct: Number(rec.progression_pct),
    status: String(rec.status),
    version: Number(rec.version),
    idempotency_key: rec.idempotency_key ? String(rec.idempotency_key) : null,
    audit_checksum: String(rec.audit_checksum),
    dependencies: parseDependencies(rec.dependencies),
    exercises,
    created_at: toIsoString(rec.created_at),
    updated_at: toIsoString(rec.updated_at),
    deleted_at: rec.deleted_at ? toIsoString(rec.deleted_at) : null,
  };
}

export class F02WorkoutPlannerRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory = clientFactory ?? defaultClientFactory;
  }

  private async fetchPlanExercises(
    client: DbClientLike,
    tenantId: string,
    planId: string
  ): Promise<PlanExerciseRow[]> {
    const res = await client.query(
      `SELECT id, plan_id, tenant_id, exercise_key, exercise_name, target_sets,
              target_reps, base_weight_kg, progression_step_kg, sort_order, created_at
       FROM public.r14_f02_plan_exercises
       WHERE plan_id = $1 AND tenant_id = $2
       ORDER BY sort_order ASC, created_at ASC`,
      [planId, tenantId]
    );
    return res.rows.map((row) => normalizeExerciseRow(row));
  }

  private async insertExercises(
    client: DbClientLike,
    tenantId: string,
    planId: string,
    exercises: PlanExerciseInput[]
  ): Promise<PlanExerciseRow[]> {
    const inserted: PlanExerciseRow[] = [];
    for (let idx = 0; idx < exercises.length; idx += 1) {
      const ex = exercises[idx];
      const exId = randomUUID();
      const res = await client.query(
        `INSERT INTO public.r14_f02_plan_exercises (
           id, plan_id, tenant_id, exercise_key, exercise_name, target_sets,
           target_reps, base_weight_kg, progression_step_kg, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, plan_id, tenant_id, exercise_key, exercise_name, target_sets,
                   target_reps, base_weight_kg, progression_step_kg, sort_order, created_at`,
        [
          exId,
          planId,
          tenantId,
          ex.exercise_key,
          ex.exercise_name,
          ex.target_sets,
          ex.target_reps,
          ex.base_weight_kg,
          ex.progression_step_kg ?? 2.5,
          ex.sort_order ?? idx,
        ]
      );
      if (res.rows[0]) {
        inserted.push(normalizeExerciseRow(res.rows[0]));
      }
    }
    return inserted;
  }

  public async exerciseLibrary(tenantId: string, term: string) {
    const db = await this.clientFactory(tenantId);
    try {
      const result = await db.query(
        `SELECT id,name FROM public.exercises
 WHERE (user_id=$1 OR user_id IS NULL OR shared_with_public IS TRUE) AND position(lower($2) in lower(name))>0
 ORDER BY lower(name),id LIMIT 25`,
        [tenantId, term]
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
      }));
    } finally {
      db.release?.();
    }
  }

  private async calculateProgression(
    db: DbClientLike,
    tenantId: string,
    planId: string
  ) {
    const result = await db.query(
      `SELECT p.version,p.progression_pct,x.exercise_key,x.exercise_name,x.target_sets,x.target_reps,x.base_weight_kg,x.progression_step_kg,
 completed.successful,completed.total,completed.entry_id,
 p.payload_json->'appliedEntries'->>x.exercise_key AS last_entry
 FROM public.r14_f02_workout_plans p
 JOIN public.r14_f02_plan_exercises x ON x.plan_id=p.id AND x.tenant_id=p.tenant_id
 LEFT JOIN LATERAL (
 SELECT e.id::text AS entry_id,count(*)::int AS total,count(*) FILTER (WHERE s.reps>=x.target_reps AND s.weight>=x.base_weight_kg)::int AS successful
 FROM public.exercise_entries e JOIN public.exercise_entry_sets s ON s.exercise_entry_id=e.id
 WHERE e.user_id=p.tenant_id AND e.exercise_id::text=x.exercise_key
 AND s.completed_at IS NOT NULL AND COALESCE(s.set_type,'') NOT IN ('warmup','warm-up')
 GROUP BY e.id ORDER BY max(s.completed_at) DESC,e.id LIMIT 1
 ) completed ON true
 WHERE p.tenant_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND p.status='active'
 ORDER BY x.sort_order,x.id`,
      [tenantId, planId]
    );
    return result.rows.map((row) => {
      const base = Number(row.base_weight_kg),
        step = Number(row.progression_step_kg);
      const earned =
        row.entry_id !== row.last_entry &&
        Number(row.successful ?? 0) >= Number(row.target_sets);
      const increase = Math.min(
        step,
        (base * Number(row.progression_pct)) / 100
      );
      return {
        exercise_key: String(row.exercise_key),
        exercise_name: String(row.exercise_name),
        version: Number(row.version),
        entry_id: row.entry_id === null ? null : String(row.entry_id),
        base_weight_kg: base,
        completed_sets: Number(row.total ?? 0),
        qualified_sets: Number(row.successful ?? 0),
        next_weight_kg: earned
          ? Math.min(1000, Math.floor((base + increase + 1e-9) * 100) / 100)
          : base,
      };
    });
  }
  public async progression(tenantId: string, planId: string) {
    const db = await this.clientFactory(tenantId);
    try {
      return await this.calculateProgression(db, tenantId, planId);
    } finally {
      db.release?.();
    }
  }
  public async applyProgression(
    tenantId: string,
    planId: string,
    actorId: string,
    expectedVersion: number,
    review: string
  ) {
    const db = await this.clientFactory(tenantId);
    try {
      await db.query('BEGIN');
      const locked = await db.query(
        "SELECT version FROM public.r14_f02_workout_plans WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL AND status='active' FOR UPDATE",
        [tenantId, planId]
      );
      if (!locked.rows[0]) {
        await db.query('ROLLBACK');
        return 'NOT_FOUND' as const;
      }
      const items = await this.calculateProgression(db, tenantId, planId);
      const changed = items.filter(
        (i) => i.entry_id && i.next_weight_kg > i.base_weight_kg
      );
      if (
        Number(locked.rows[0].version) !== expectedVersion ||
        !changed.length ||
        computeSha256Hex(items) !== review
      ) {
        await db.query('ROLLBACK');
        return 'STALE' as const;
      }
      const applied = Object.fromEntries(
        changed.map((item) => [item.exercise_key, item.entry_id])
      );
      const checksum = computeSha256Hex({
        tenantId,
        planId,
        actorId,
        expectedVersion,
        items,
      });
      for (const item of changed) {
        const updated = await db.query(
          'UPDATE public.r14_f02_plan_exercises SET base_weight_kg=$4 WHERE tenant_id=$1 AND plan_id=$2 AND exercise_key=$3 RETURNING id',
          [tenantId, planId, item.exercise_key, item.next_weight_kg]
        );
        if (updated.rows.length !== 1)
          throw new Error('Plan exercise changed.');
      }
      const result = await db.query(
        `UPDATE public.r14_f02_workout_plans SET version=version+1,updated_at=NOW(),audit_checksum=$3,
 payload_json=jsonb_set(payload_json,'{appliedEntries}',COALESCE(payload_json->'appliedEntries','{}'::jsonb)||$4::jsonb)
 WHERE tenant_id=$1 AND id=$2 RETURNING id,tenant_id,actor_id,plan_name,progression_pct,status,version,idempotency_key,audit_checksum,dependencies,created_at,updated_at,deleted_at`,
        [tenantId, planId, checksum, JSON.stringify(applied)]
      );
      const row = normalizePlanRow(
        result.rows[0],
        await this.fetchPlanExercises(db, tenantId, planId)
      );
      await db.query('COMMIT');
      return row;
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      db.release?.();
    }
  }

  public async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    createDigest: string
  ): Promise<WorkoutPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT id, tenant_id, actor_id, plan_name, progression_pct, status, version,
                idempotency_key, audit_checksum, dependencies, created_at, updated_at, deleted_at
         FROM public.r14_f02_workout_plans
         WHERE tenant_id = $1 AND idempotency_key = $2 AND payload_json->>'createDigest'=$3 AND deleted_at IS NULL
         LIMIT 1`,
        [tenantId, idempotencyKey, createDigest]
      );
      const rawPlan = res.rows[0];
      if (!rawPlan) {
        return null;
      }
      const planId = String((rawPlan as unknown as RawPlanRecord).id);
      const exercises = await this.fetchPlanExercises(client, tenantId, planId);
      return normalizePlanRow(rawPlan, exercises);
    } finally {
      client.release?.();
    }
  }

  public async createPlan(
    input: CreateWorkoutPlanInput
  ): Promise<WorkoutPlanRow> {
    const client = await this.clientFactory(input.tenantId);
    const planId = input.id ?? randomUUID();
    try {
      await client.query('BEGIN');
      const planRes = await client.query(
        `INSERT INTO public.r14_f02_workout_plans (
           id, tenant_id, actor_id, plan_name, progression_pct, status, version,
           idempotency_key, audit_checksum, dependencies,payload_json
         )
         VALUES ($1, $2, $3, $4, $5, 'active', 1, $6, $7::text, $8::jsonb,jsonb_build_object('createDigest',$7::text))
         RETURNING id, tenant_id, actor_id, plan_name, progression_pct, status, version,
                   idempotency_key, audit_checksum, dependencies, created_at, updated_at, deleted_at`,
        [
          planId,
          input.tenantId,
          input.actorId,
          input.planName,
          input.progressionPct,
          input.idempotencyKey,
          input.auditChecksum,
          JSON.stringify(input.dependencies),
        ]
      );
      const rawPlan = planRes.rows[0];
      if (!rawPlan) {
        throw new Error('Failed to insert workout plan row.');
      }
      const insertedExercises = await this.insertExercises(
        client,
        input.tenantId,
        planId,
        input.exercises
      );
      await client.query('COMMIT');
      return normalizePlanRow(rawPlan, insertedExercises);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release?.();
    }
  }

  public async listPlans(tenantId: string): Promise<WorkoutPlanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const plansRes = await client.query(
        `SELECT id, tenant_id, actor_id, plan_name, progression_pct, status, version,
                idempotency_key, audit_checksum, dependencies, created_at, updated_at, deleted_at
         FROM public.r14_f02_workout_plans
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC`,
        [tenantId]
      );
      if (plansRes.rows.length === 0) {
        return [];
      }
      const planIds = plansRes.rows.map((row) =>
        String((row as unknown as RawPlanRecord).id)
      );
      const exercisesRes = await client.query(
        `SELECT id, plan_id, tenant_id, exercise_key, exercise_name, target_sets,
                target_reps, base_weight_kg, progression_step_kg, sort_order, created_at
         FROM public.r14_f02_plan_exercises
         WHERE tenant_id = $1 AND plan_id = ANY($2::uuid[])
         ORDER BY sort_order ASC, created_at ASC`,
        [tenantId, planIds]
      );
      const exercisesByPlan = new Map<string, PlanExerciseRow[]>();
      for (const rawEx of exercisesRes.rows) {
        const ex = normalizeExerciseRow(rawEx);
        const list = exercisesByPlan.get(ex.plan_id) ?? [];
        list.push(ex);
        exercisesByPlan.set(ex.plan_id, list);
      }
      return plansRes.rows.map((rawPlan) => {
        const planId = String((rawPlan as unknown as RawPlanRecord).id);
        return normalizePlanRow(rawPlan, exercisesByPlan.get(planId) ?? []);
      });
    } finally {
      client.release?.();
    }
  }

  public async getPlanById(
    tenantId: string,
    planId: string
  ): Promise<WorkoutPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT id, tenant_id, actor_id, plan_name, progression_pct, status, version,
                idempotency_key, audit_checksum, dependencies, created_at, updated_at, deleted_at
         FROM public.r14_f02_workout_plans
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [planId, tenantId]
      );
      const rawPlan = res.rows[0];
      if (!rawPlan) {
        return null;
      }
      const exercises = await this.fetchPlanExercises(client, tenantId, planId);
      return normalizePlanRow(rawPlan, exercises);
    } finally {
      client.release?.();
    }
  }

  public async updatePlan(
    input: UpdateWorkoutPlanInput
  ): Promise<'CONFLICT' | 'NOT_FOUND' | WorkoutPlanRow> {
    const client = await this.clientFactory(input.tenantId);
    try {
      await client.query('BEGIN');
      const updateRes = await client.query(
        `UPDATE public.r14_f02_workout_plans
         SET plan_name = COALESCE($4, plan_name),
             progression_pct = COALESCE($5, progression_pct),
             status = COALESCE($6, status),
             dependencies = COALESCE($7::jsonb, dependencies),
             audit_checksum = $8,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING id, tenant_id, actor_id, plan_name, progression_pct, status, version,
                   idempotency_key, audit_checksum, dependencies, created_at, updated_at, deleted_at`,
        [
          input.planId,
          input.tenantId,
          input.expectedVersion,
          input.planName ?? null,
          input.progressionPct ?? null,
          input.status ?? null,
          input.dependencies ? JSON.stringify(input.dependencies) : null,
          input.auditChecksum,
        ]
      );
      const updatedRaw = updateRes.rows[0];
      if (!updatedRaw) {
        const existsRes = await client.query(
          `SELECT id
           FROM public.r14_f02_workout_plans
           WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
           LIMIT 1`,
          [input.planId, input.tenantId]
        );
        await client.query('ROLLBACK');
        return existsRes.rows.length > 0 ? 'CONFLICT' : 'NOT_FOUND';
      }

      let exercises: PlanExerciseRow[];
      if (input.exercises) {
        await client.query(
          `DELETE FROM public.r14_f02_plan_exercises
           WHERE plan_id = $1 AND tenant_id = $2`,
          [input.planId, input.tenantId]
        );
        exercises = await this.insertExercises(
          client,
          input.tenantId,
          input.planId,
          input.exercises
        );
      } else {
        exercises = await this.fetchPlanExercises(
          client,
          input.tenantId,
          input.planId
        );
      }

      await client.query('COMMIT');
      return normalizePlanRow(updatedRaw, exercises);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release?.();
    }
  }

  public async deletePlanCascade(
    tenantId: string,
    planId: string
  ): Promise<DeletePlanCascadeResult> {
    const client = await this.clientFactory(tenantId);
    try {
      await client.query('BEGIN');
      const deleteExercisesRes = await client.query(
        `DELETE FROM public.r14_f02_plan_exercises
         WHERE plan_id = $1 AND tenant_id = $2`,
        [planId, tenantId]
      );
      const softDeleteRes = await client.query(
        `UPDATE public.r14_f02_workout_plans
         SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [planId, tenantId]
      );
      if (softDeleteRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return { deleted: false, deletedExercisesCount: 0 };
      }
      await client.query('COMMIT');
      return {
        deleted: true,
        deletedExercisesCount:
          deleteExercisesRes.rowCount ?? deleteExercisesRes.rows.length,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release?.();
    }
  }
}
