import { z } from 'zod';

export const R14F41KalmanTdeeEstimateSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  window_days: z.number().int().min(1).max(90),
  observed_weight_kg: z.number().positive(),
  avg_intake_kcal: z.number().int().min(0),
  estimated_tdee_kcal: z.number().int().min(0),
  kalman_error_kcal: z.number().int().min(0),
  interpolated_days: z.number().int().min(0),
  state_digest: z.string().length(64),
  status: z.enum(['converged', 'sla_breach', 'interpolated', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F42WearableHubSyncSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  provider: z.enum(['garmin', 'oura', 'whoop', 'apple_health', 'fitbit']),
  oauth_token_sha256: z.string().length(64),
  records_ingested: z.number().int().min(0),
  sync_uptime_bps: z.number().int().min(0).max(10000),
  webhook_hmac: z.string().length(64),
  status: z.enum(['synced', 'sla_breach', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F43ReadinessStrainScoreSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  device_class: z.enum(['ring', 'watch', 'strap', 'phone']),
  hrv_ms: z.number().int().min(0),
  rhr_bpm: z.number().int().min(25).max(220),
  sleep_hours: z.number().min(0).max(24),
  readiness_score: z.number().int().min(0).max(100),
  strain_score: z.number().min(0).max(21),
  wellness_disclaimer: z.string().min(1).max(128),
  baseline_digest: z.string().length(64),
  status: z.enum(['calibrated', 'low_readiness', 'uncalibrated', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F44BarcodeLabelScanSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  barcode_gtin: z.string().min(8).max(32),
  source_catalog: z.enum(['openfoodfacts', 'usda', 'r34_label_ocr']),
  product_name: z.string().min(1).max(255),
  calories_kcal: z.number().int().min(0),
  protein_g: z.number().min(0),
  scan_latency_ms: z.number().int().min(0),
  cache_digest: z.string().length(64),
  status: z.enum(['logged', 'sla_breach', 'ocr_fallback', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F45MultimodalMealLogSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  input_modality: z.enum(['plate_photo', 'voice_r10', 'hybrid']),
  locale_code: z.string().min(2).max(32),
  estimated_grams: z.number().int().min(1),
  estimated_kcal: z.number().int().min(0),
  log_latency_ms: z.number().int().min(0),
  ephemeral_media_purged: z.boolean(),
  media_sha256: z.string().length(64),
  status: z.enum(['logged', 'sla_breach', 'needs_portion_review', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F41KalmanTdeeEstimate = z.infer<
  typeof R14F41KalmanTdeeEstimateSchema
>;
export type R14F42WearableHubSync = z.infer<typeof R14F42WearableHubSyncSchema>;
export type R14F43ReadinessStrainScore = z.infer<
  typeof R14F43ReadinessStrainScoreSchema
>;
export type R14F44BarcodeLabelScan = z.infer<
  typeof R14F44BarcodeLabelScanSchema
>;
export type R14F45MultimodalMealLog = z.infer<
  typeof R14F45MultimodalMealLogSchema
>;
