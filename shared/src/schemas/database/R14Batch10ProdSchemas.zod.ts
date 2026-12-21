import { z } from 'zod';

export const R14F46GroceryMealPlanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  plan_title: z.string().min(1).max(255),
  weekly_budget_cents: z.number().int().positive(),
  estimated_cost_cents: z.number().int().min(0),
  target_protein_g: z.number().int().min(0),
  excluded_allergens_json: z.array(z.string()),
  plans_per_week_rate: z.number().min(0),
  prefs_digest: z.string().length(64),
  status: z.enum(['optimized', 'over_budget', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F47HypertrophyDeloadPlanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  mesocycle_name: z.string().min(1).max(255),
  weekly_sets: z.number().int().min(1).max(60),
  estimated_1rm_kg: z.number().positive(),
  target_rpe: z.number().min(5).max(10),
  injury_risk_flag: z.boolean(),
  auto_deload_triggered: z.boolean(),
  pr_progression_pct: z.number().min(0),
  progression_digest: z.string().length(64),
  status: z.enum(['progressing', 'deloading', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F48EnduranceRaceModelSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  race_distance: z.enum(['5k', '10k', 'half_marathon', 'marathon']),
  trimp_score: z.number().min(0),
  trimp_source: z.enum(['gps_pace', 'hr_trimp_fallback']),
  ctl_score: z.number().min(0),
  atl_score: z.number().min(0),
  tsb_score: z.number(),
  predicted_finish_sec: z.number().int().min(60),
  prediction_error_pct: z.number().min(0),
  gps_privacy_zone_radius_m: z.number().int().min(0),
  route_digest: z.string().length(64),
  status: z.enum(['calibrated', 'indoor_fallback', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F49TrainerCoachRosterSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  roster_name: z.string().min(1).max(255),
  active_client_count: z.number().int().min(0),
  client_consent_granted: z.boolean(),
  invite_token_sha256: z.string().length(64),
  consent_acl_hmac: z.string().length(64),
  weekly_checkin_cadence: z.enum(['daily', 'weekly', 'biweekly']),
  status: z.enum(['active', 'sla_breach', 'paused', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F50CorporateChallengeSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  challenge_name: z.string().min(1).max(255),
  participant_count: z.number().int().min(10),
  participation_rate_pct: z.number().min(0).max(100),
  max_daily_steps_per_user: z.number().int().min(0),
  anti_cheat_verified: z.boolean(),
  leaderboard_digest: z.string().length(64),
  challenge_hmac: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'completed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F46GroceryMealPlan = z.infer<typeof R14F46GroceryMealPlanSchema>;
export type R14F47HypertrophyDeloadPlan = z.infer<
  typeof R14F47HypertrophyDeloadPlanSchema
>;
export type R14F48EnduranceRaceModel = z.infer<
  typeof R14F48EnduranceRaceModelSchema
>;
export type R14F49TrainerCoachRoster = z.infer<
  typeof R14F49TrainerCoachRosterSchema
>;
export type R14F50CorporateChallenge = z.infer<
  typeof R14F50CorporateChallengeSchema
>;
