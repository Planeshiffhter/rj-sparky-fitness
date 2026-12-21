import { z } from 'zod';

export const R14F76WhiteLabelGymSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  gym_brand_name: z.string().min(1).max(255),
  custom_domain: z.string().min(3).max(255),
  theme_primary_hex: z.string().min(4).max(16),
  r22_tenant_isolated: z.boolean(),
  pwa_wrapper_enabled: z.boolean(),
  active_white_label_gyms_count: z.number().int().min(0),
  monthly_fee_usd: z.number().min(0),
  brand_digest: z.string().length(64),
  domain_hmac: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'suspended', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F77PopulationBenchmarkSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  cohort_segment: z.string().min(1).max(128),
  epsilon_dp_budget: z.number().positive().max(1.0),
  opt_in_verified: z.boolean(),
  active_ent_contracts_count: z.number().int().min(0),
  benchmark_metric_value: z.number(),
  benchmark_digest: z.string().length(64),
  dp_proof_hmac: z.string().length(64),
  status: z.enum(['published', 'sla_breach', 'budget_exhausted', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F78ErgonomicMicrobreakSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  drill_name: z.string().min(1).max(255),
  local_only_idle_detection: z.boolean(),
  calendar_quiet_hours_respected: z.boolean(),
  weekly_b2b_dau_pct: z.number().min(0).max(100),
  break_duration_seconds: z.number().int().positive(),
  drill_digest: z.string().length(64),
  status: z.enum(['scheduled', 'sla_breach', 'snoozed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F79OpenWeightEconomicsSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  model_id: z.string().min(1).max(128),
  weight_license: z.string().min(1).max(64),
  gpu_tier: z.enum(['budget_l4', 'balanced_a40', 'enterprise_h100']),
  cost_per_active_user_usd: z.number().min(0),
  gross_margin_pct: z.number().min(0).max(100),
  qwen3_guard_enabled: z.boolean(),
  economics_digest: z.string().length(64),
  status: z.enum(['approved', 'sla_breach', 'quarantined', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F80AutonomousNlExecSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  tool_action: z.enum([
    'sync_garmin_biometrics',
    'log_meal_photo_macros',
    'trigger_ha_wellness_scene',
    'adapt_training_block',
    'export_clinician_summary',
  ]),
  natural_language_intent: z.string().min(5),
  r38_private_model_routed: z.boolean(),
  r03_durable_cron_enabled: z.boolean(),
  execution_latency_ms: z.number().int().min(0),
  exec_digest: z.string().length(64),
  execution_hmac: z.string().length(64),
  status: z.enum(['executed', 'sla_breach', 'blocked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F76WhiteLabelGym = z.infer<typeof R14F76WhiteLabelGymSchema>;
export type R14F77PopulationBenchmark = z.infer<
  typeof R14F77PopulationBenchmarkSchema
>;
export type R14F78ErgonomicMicrobreak = z.infer<
  typeof R14F78ErgonomicMicrobreakSchema
>;
export type R14F79OpenWeightEconomics = z.infer<
  typeof R14F79OpenWeightEconomicsSchema
>;
export type R14F80AutonomousNlExec = z.infer<
  typeof R14F80AutonomousNlExecSchema
>;
