import { z } from 'zod';

export const R14F61ClientProgressPackSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  client_label: z.string().min(1).max(255),
  template_id: z.string().min(1).max(64),
  coach_weekly_use_pct: z.number().min(0).max(100),
  white_label_brand: z.string().min(1).max(128),
  r38_narrative_enabled: z.boolean(),
  coach_token_scoped: z.boolean(),
  pdf_pack_digest: z.string().length(64),
  pack_hmac: z.string().length(64),
  status: z.enum(['rendered', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F62HrisSsoProvisioningSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  hris_provider: z.enum(['workday', 'okta', 'bamboohr']),
  protocol_mode: z.enum(['scim_2_0', 'oidc']),
  synced_member_count: z.number().int().min(0),
  onboarding_minutes: z.number().min(0),
  pii_minimized: z.boolean(),
  connector_retry_count: z.number().int().min(0),
  sync_digest: z.string().length(64),
  webhook_hmac: z.string().length(64),
  status: z.enum(['synced', 'sla_breach', 'retrying', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F63WellnessStipendLedgerSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  reward_channel: z.enum(['gift_card', 'hsa', 'gear_stipend']),
  points_redeemed: z.number().int().min(1),
  gmv_cents: z.number().int().min(0),
  platform_fee_cents: z.number().int().min(0),
  reward_redemption_pct: z.number().min(0).max(100),
  wearable_verified: z.boolean(),
  fraud_check_passed: z.boolean(),
  ledger_digest: z.string().length(64),
  webhook_hmac: z.string().length(64),
  status: z.enum(['redeemed', 'sla_breach', 'flagged', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F64PtWebrtcSessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  room_code: z.string().min(1).max(128),
  media_mode: z.enum(['video_hd', 'audio_first_fallback']),
  bandwidth_kbps: z.number().int().min(0),
  coach_adoption_pct: z.number().min(0).max(100),
  e2ee_consent_granted: z.boolean(),
  r38_notes_enabled: z.boolean(),
  session_digest: z.string().length(64),
  room_token_hmac: z.string().length(64),
  status: z.enum([
    'active',
    'audio_fallback',
    'sla_breach',
    'ended',
    'deleted',
  ]),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F65CircadianSleepPlanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  schedule_mode: z.enum(['standard', 'shift_work', 'jet_lag']),
  timezone_shift_hours: z.number(),
  avg_sleep_gain_minutes: z.number().min(0),
  light_exposure_window: z.string().min(1).max(128),
  local_telemetry_only: z.boolean(),
  trend_over_absolute: z.boolean(),
  plan_digest: z.string().length(64),
  status: z.enum(['optimized', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F61ClientProgressPack = z.infer<
  typeof R14F61ClientProgressPackSchema
>;
export type R14F62HrisSsoProvisioning = z.infer<
  typeof R14F62HrisSsoProvisioningSchema
>;
export type R14F63WellnessStipendLedger = z.infer<
  typeof R14F63WellnessStipendLedgerSchema
>;
export type R14F64PtWebrtcSession = z.infer<typeof R14F64PtWebrtcSessionSchema>;
export type R14F65CircadianSleepPlan = z.infer<
  typeof R14F65CircadianSleepPlanSchema
>;
