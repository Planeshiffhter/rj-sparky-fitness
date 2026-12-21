import { z } from 'zod';

export const R14F51HrWellnessRoiSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  org_unit_label: z.string().min(1).max(255),
  cohort_size: z.number().int().min(10),
  burnout_risk_index: z.number().min(0).max(100),
  projected_nrr_pct: z.number().min(0),
  estimated_roi_bps: z.number().int().min(0),
  aggregate_digest: z.string().length(64),
  status: z.enum(['published', 'sla_breach', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F52CycleSyncedPlanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  cycle_phase: z.enum(['menstrual', 'follicular', 'ovulatory', 'luteal']),
  intensity_multiplier: z.number().min(0.5).max(1.25),
  e2ee_cipher_algo: z.literal('AES-256-GCM'),
  ciphertext_digest: z.string().length(64),
  retention_lift_pct: z.number().min(0),
  status: z.enum(['synced', 'sla_breach', 'paused', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F53HealthspanScoreSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  vo2max_ml_kg_min: z.number().positive(),
  hrv_ms: z.number().int().min(0),
  sleep_hours: z.number().min(0).max(24),
  strength_index: z.number().min(0).max(100),
  pace_of_aging: z.number().min(0.5).max(1.5),
  healthspan_score: z.number().int().min(0).max(100),
  monthly_view_rate_pct: z.number().min(0).max(100),
  peer_reviewed_formula_ref: z.string().min(1).max(255),
  wellness_disclaimer: z.literal('non_diagnostic_wellness_only'),
  longevity_digest: z.string().length(64),
  status: z.enum(['computed', 'sla_breach', 'stale', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F54FhirR4ExportSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  target_clinic_label: z.string().min(1).max(255),
  export_mode: z.literal('read_only_export'),
  explicit_user_consent: z.boolean(),
  resource_count: z.number().int().min(1),
  fhir_r4_valid: z.boolean(),
  bundle_digest: z.string().length(64),
  export_hmac: z.string().length(64),
  status: z.enum(['exported', 'revoked', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F55OfflineSqliteSyncSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  device_label: z.string().min(1).max(255),
  device_cache_encrypted: z.boolean(),
  crdt_merge_strategy: z.enum(['set_lww_crdt', 'or_set_crdt']),
  merged_set_count: z.number().int().min(0),
  lost_sets_count: z.number().int().min(0),
  delta_checksum: z.string().length(64),
  sync_hmac: z.string().length(64),
  status: z.enum(['synced', 'sla_breach', 'conflict_resolved', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F51HrWellnessRoi = z.infer<typeof R14F51HrWellnessRoiSchema>;
export type R14F52CycleSyncedPlan = z.infer<typeof R14F52CycleSyncedPlanSchema>;
export type R14F53HealthspanScore = z.infer<typeof R14F53HealthspanScoreSchema>;
export type R14F54FhirR4Export = z.infer<typeof R14F54FhirR4ExportSchema>;
export type R14F55OfflineSqliteSync = z.infer<
  typeof R14F55OfflineSqliteSyncSchema
>;
