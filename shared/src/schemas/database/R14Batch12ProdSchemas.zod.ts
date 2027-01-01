import { z } from 'zod';

export const R14F56CgmBiomarkerOverlaySchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  sensor_source: z.enum(['dexcom', 'libre', 'r34_lab_pdf']),
  avg_glucose_mg_dl: z.number().positive(),
  time_in_range_pct: z.number().min(0).max(100),
  lab_upload_conv_pct: z.number().min(0).max(100),
  e2ee_cipher_algo: z.literal('AES-256-GCM'),
  wellness_disclaimer: z.literal('non_medical_wellness_only'),
  biomarker_digest: z.string().length(64),
  status: z.enum(['correlated', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F57VoiceGymSessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  locale_code: z.string().min(2).max(32),
  exercise_name: z.string().min(1).max(255),
  logged_reps: z.number().int().min(1),
  logged_weight_kg: z.number().min(0),
  voice_log_latency_ms: z.number().int().min(0),
  vad_noise_gate_enabled: z.boolean(),
  ephemeral_audio_purged: z.boolean(),
  audio_session_digest: z.string().length(64),
  status: z.enum(['logged', 'sla_breach', 'noise_filtered', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F58BarbellFormSessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  lift_type: z.enum(['squat', 'bench', 'deadlift', 'overhead_press']),
  mean_bar_velocity_mps: z.number().min(0),
  bar_path_deviation_mm: z.number().min(0),
  tracking_fps: z.number().int().min(1),
  framing_confidence_pct: z.number().min(0).max(100),
  on_device_only: z.boolean(),
  kinematics_digest: z.string().length(64),
  status: z.enum(['analyzed', 'sla_breach', 'needs_reframe', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F59CbtHabitLoopSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  habit_cue_label: z.string().min(1).max(255),
  tone_variant: z.enum([
    'empathetic_coach',
    'neutral_scientist',
    'celebratory_peer',
  ]),
  journal_e2ee_encrypted: z.boolean(),
  weekend_binge_reduction_pct: z.number().min(0).max(100),
  habit_graph_digest: z.string().length(64),
  nudge_hmac: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'paused', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F60FamilyPodPlanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  pod_name: z.string().min(1).max(255),
  member_count: z.number().int().min(1).max(4),
  avg_members_per_pod: z.number().min(1),
  hide_weight_default: z.boolean(),
  per_metric_acl_enabled: z.boolean(),
  pod_acl_digest: z.string().length(64),
  pod_acl_hmac: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'paused', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F56CgmBiomarkerOverlay = z.infer<
  typeof R14F56CgmBiomarkerOverlaySchema
>;
export type R14F57VoiceGymSession = z.infer<typeof R14F57VoiceGymSessionSchema>;
export type R14F58BarbellFormSession = z.infer<
  typeof R14F58BarbellFormSessionSchema
>;
export type R14F59CbtHabitLoop = z.infer<typeof R14F59CbtHabitLoopSchema>;
export type R14F60FamilyPodPlan = z.infer<typeof R14F60FamilyPodPlanSchema>;
