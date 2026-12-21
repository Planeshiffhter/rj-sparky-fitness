import { z } from 'zod';

export const R14F66FitWrappedReelSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  recap_month: z.string().regex(/^\d{4}-\d{2}$/),
  aspect_ratio: z.literal('9:16'),
  social_share_rate_pct: z.number().min(0).max(100),
  opt_in_anonymized_share: z.boolean(),
  spot_k8s_batched: z.boolean(),
  r38_highlight_script_enabled: z.boolean(),
  reel_digest: z.string().length(64),
  share_hmac: z.string().length(64),
  status: z.enum(['rendered', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F67RegionalCuisineGraphSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  region_code: z.enum(['india', 'apac', 'latam', 'mena']),
  dish_name: z.string().min(1).max(255),
  macro_accuracy_pct: z.number().min(0).max(100),
  confidence_band_pct: z.number().positive().max(50),
  community_verified: z.boolean(),
  r42_ontology_linked: z.boolean(),
  dish_graph_digest: z.string().length(64),
  status: z.enum(['verified', 'sla_breach', 'pending_review', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F68MenuMacroRecSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  restaurant_label: z.string().min(1).max(255),
  top_dish_recommendation: z.string().min(1).max(255),
  monthly_usage_count: z.number().int().min(0),
  ephemeral_image_purged: z.boolean(),
  r42_ingredient_fallback_used: z.boolean(),
  r38_swap_suggested: z.boolean(),
  menu_ocr_digest: z.string().length(64),
  status: z.enum(['recommended', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F69Glp1ProteinGuardSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  protein_g_per_kg: z.number().min(0),
  resistance_sessions_per_week: z.number().int().min(0),
  non_prescribing_wellness_only: z.boolean(),
  r38_low_appetite_meals_enabled: z.boolean(),
  guard_digest: z.string().length(64),
  compliance_hmac: z.string().length(64),
  status: z.enum(['compliant', 'protein_alert', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F70InjurySubstitutionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  affected_joint: z.string().min(1).max(128),
  pain_severity_score: z.number().int().min(1).max(10),
  original_exercise: z.string().min(1).max(255),
  substituted_exercise: z.string().min(1).max(255),
  plan_continuity_pct: z.number().min(0).max(100),
  non_diagnostic_acknowledged: z.boolean(),
  doctor_referral_triggered: z.boolean(),
  biomechanics_digest: z.string().length(64),
  status: z.enum(['substituted', 'refer_doctor', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F66FitWrappedReel = z.infer<typeof R14F66FitWrappedReelSchema>;
export type R14F67RegionalCuisineGraph = z.infer<
  typeof R14F67RegionalCuisineGraphSchema
>;
export type R14F68MenuMacroRec = z.infer<typeof R14F68MenuMacroRecSchema>;
export type R14F69Glp1ProteinGuard = z.infer<
  typeof R14F69Glp1ProteinGuardSchema
>;
export type R14F70InjurySubstitution = z.infer<
  typeof R14F70InjurySubstitutionSchema
>;
