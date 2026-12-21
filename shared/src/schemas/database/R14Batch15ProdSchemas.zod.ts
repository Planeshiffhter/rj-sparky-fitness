import { z } from 'zod';

export const R14F71SovereignPackSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  deployment_mode: z.enum(['docker_single', 'helm_vpc', 'air_gapped_bundle']),
  ollama_local_enabled: z.boolean(),
  air_gapped_verified: z.boolean(),
  docker_pull_count: z.number().int().min(0),
  paid_ent_sla_tier: z.boolean(),
  pack_digest: z.string().length(64),
  bundle_hmac: z.string().length(64),
  status: z.enum(['packaged', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F72RetentionExperimentSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  experiment_key: z.string().min(1).max(128),
  cohort_anonymized: z.boolean(),
  global_frequency_cap_per_day: z.number().int().min(1).max(3),
  experiments_per_quarter: z.number().int().min(0),
  free_to_pro_lift_pct: z.number(),
  experiment_digest: z.string().length(64),
  status: z.enum(['running', 'sla_breach', 'paused', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F73CoachMarketplaceSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  program_title: z.string().min(1).max(255),
  r19_cert_verified: z.boolean(),
  coach_rating_score: z.number().min(0).max(5),
  program_price_cents: z.number().int().min(0),
  platform_take_cents: z.number().int().min(0),
  annualized_gmv_usd: z.number().min(0),
  program_digest: z.string().length(64),
  payout_hmac: z.string().length(64),
  status: z.enum(['published', 'sla_breach', 'suspended', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F74WellnessMcpGrantSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  agent_client_name: z.string().min(1).max(128),
  metric_scope_list: z.array(z.string().min(1)),
  r22_oauth_scoped: z.boolean(),
  r38_firewall_passed: z.boolean(),
  pro_mcp_adoption_pct: z.number().min(0).max(100),
  grant_digest: z.string().length(64),
  token_hmac: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F75HydrationSweatModelSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  ambient_temp_c: z.number(),
  sweat_rate_l_per_hr: z.number().min(0),
  sodium_mg_per_hr: z.number().int().min(0),
  fluid_loss_error_pct: z.number().min(0).max(100),
  coarse_weather_loc_only: z.boolean(),
  weigh_in_calibrated: z.boolean(),
  model_digest: z.string().length(64),
  status: z.enum(['calibrated', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F71SovereignPack = z.infer<typeof R14F71SovereignPackSchema>;
export type R14F72RetentionExperiment = z.infer<
  typeof R14F72RetentionExperimentSchema
>;
export type R14F73CoachMarketplace = z.infer<
  typeof R14F73CoachMarketplaceSchema
>;
export type R14F74WellnessMcpGrant = z.infer<
  typeof R14F74WellnessMcpGrantSchema
>;
export type R14F75HydrationSweatModel = z.infer<
  typeof R14F75HydrationSweatModelSchema
>;
