import { z } from 'zod';

export const R14F01NutritionLogRowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  barcode: z.string().max(64).nullable(),
  meal_name: z.string().min(1).max(255),
  calories: z.number().nonnegative(),
  protein_g: z.number().nonnegative(),
  carbs_g: z.number().nonnegative(),
  fat_g: z.number().nonnegative(),
  status: z.string().min(1).max(32),
  version: z.number().int().positive(),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F02WorkoutPlanRowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  plan_name: z.string().min(1).max(255),
  progression_pct: z.number().nonnegative(),
  status: z.string().min(1).max(32),
  version: z.number().int().positive(),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  actor_id: z.string().uuid(),
  dependencies: z.array(z.unknown()),
});

export const R14F03WearableSyncJobRowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  provider: z.string().min(1).max(64),
  sync_cursor: z.string().max(255),
  records_ingested: z.number().int().nonnegative(),
  status: z.string().min(1).max(32),
  version: z.number().int().positive(),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  actor_id: z.string().uuid(),
  webhook_verified: z.boolean(),
});

export const R14F04BiometricReadinessRowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  hrv_ms: z.number().positive(),
  resting_hr_bpm: z.number().positive(),
  sleep_hours: z.number().nonnegative(),
  readiness_score: z.number().int().min(0).max(100).nullable(),
  recorded_date: z.iso.date().nullable(),
  device_id: z.string().min(1).max(128).nullable(),
  status: z.string().min(1).max(32),
  version: z.number().int().positive(),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  actor_id: z.string().uuid(),
  readiness_band: z.string().nullable(),
  latency_ms: z.coerce.number().int().nullable(),
  notes: z.string().nullable(),
});

export const R14F05CoachClientPortalRowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  portal_name: z.string().min(1).max(255),
  client_email_hash: z.string().length(64),
  coach_notes_ciphertext: z.string().min(1),
  coach_notes_iv: z.string().min(1),
  coach_notes_auth_tag: z.string().min(1),
  status: z.string().min(1).max(32),
  version: z.number().int().positive(),
  payload_json: z.record(z.string(), z.unknown()),
  grant_signature: z.string().length(64),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  coach_actor_id: z.string().uuid(),
  scopes: z.array(z.string()),
});

export const r14F01UsageLedgerSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  resource_id: z.string().uuid(),
  tokens_consumed: z.coerce.number().int(),
  recorded_at: z.coerce.date(),
});

export const r14F02PlanExercisesSchema = z.object({
  id: z.string().uuid(),
  plan_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  exercise_key: z.string(),
  base_weight_kg: z.coerce.number(),
  target_reps: z.coerce.number().int(),
  created_at: z.coerce.date(),
  exercise_name: z.string().nullable(),
  target_sets: z.coerce.number().int().nullable(),
  progression_step_kg: z.coerce.number(),
  sort_order: z.coerce.number().int(),
});

export const r14F05PortalPoliciesSchema = z.object({
  id: z.string().uuid(),
  portal_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  scope: z.string(),
  granted: z.boolean(),
  created_at: z.coerce.date(),
  effect: z.string(),
});

export const r14RuntimeLimitsSchema = z.object({
  tenant_id: z.string().uuid(),
  feature: z.string(),
  tokens: z.coerce.number(),
  last_refill: z.coerce.date(),
  failures: z.array(z.coerce.date()),
  degraded: z.boolean(),
});
