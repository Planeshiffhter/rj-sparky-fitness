import { z } from 'zod';

export const R14F31DeploymentReleaseMetaSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  release_tag: z.string().min(1).max(64),
  helm_chart_version: z.string().min(1).max(64),
  bundle_sha256: z.string().length(64),
  cold_boot_sec: z.number().int().min(0),
  airgapped_verified: z.boolean(),
  status: z.enum(['reconciled', 'sla_breach', 'rolled_back', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F32InstalledExtensionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  plugin_slug: z.string().min(1).max(128),
  capabilities_json: z.array(z.string()),
  manifest_hmac: z.string().length(64),
  cold_start_ms: z.number().int().min(0),
  status: z.enum(['active', 'sla_breach', 'disabled', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F33I18nOverrideBundleSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  locale_code: z.string().min(2).max(32),
  direction: z.enum(['ltr', 'rtl']),
  region_compliance_profile: z.string().min(1).max(64),
  bundle_gzip_bytes: z.number().int().min(0),
  bundle_sha256: z.string().length(64),
  status: z.enum(['published', 'sla_breach', 'draft', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F34MobileSyncCursorSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  device_key: z.string().min(1).max(128),
  cursor_token: z.string().min(1).max(160),
  pending_mutations: z.number().int().min(0),
  lighthouse_pwa_score: z.number().int().min(0).max(100),
  push_endpoint_sha256: z.string().length(64),
  status: z.enum(['synced', 'sla_breach', 'offline_queued', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F35AutonomousAgentRunSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  plan_key: z.string().min(1).max(160),
  max_steps: z.number().int().min(1).max(25),
  steps_json: z.array(z.record(z.string(), z.unknown())),
  plan_digest: z.string().length(64),
  spinup_ms: z.number().int().min(0),
  status: z.enum(['ready', 'completed', 'sla_breach', 'halted', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F31DeploymentReleaseMeta = z.infer<
  typeof R14F31DeploymentReleaseMetaSchema
>;
export type R14F32InstalledExtension = z.infer<
  typeof R14F32InstalledExtensionSchema
>;
export type R14F33I18nOverrideBundle = z.infer<
  typeof R14F33I18nOverrideBundleSchema
>;
export type R14F34MobileSyncCursor = z.infer<
  typeof R14F34MobileSyncCursorSchema
>;
export type R14F35AutonomousAgentRun = z.infer<
  typeof R14F35AutonomousAgentRunSchema
>;
