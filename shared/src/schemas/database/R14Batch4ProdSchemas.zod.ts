import { z } from 'zod';

export const R14F16ApiKeyGrantSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  sdk_target: z.string().min(1).max(64),
  grant_name: z.string().min(1).max(160),
  key_hash: z.string().length(64),
  scopes: z.array(z.string()),
  status: z.enum(['active', 'rotated', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable(),
});

export const R14F17StoragePartitionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  table_or_bucket: z.string().min(1).max(128),
  partition_key: z.string().min(1).max(128),
  retention_days: z.number().int().positive(),
  backup_uri: z.string().max(255),
  status: z.enum(['active', 'archiving', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  payload_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  backup_policy: z.record(z.string(), z.unknown()).nullable(),
  backup_status: z.string().nullable(),
  range_end: z.string().nullable(),
  range_start: z.string().nullable(),
  storage_backend: z.string().nullable(),
  tenant_hash_bucket: z.coerce.number().int().nullable(),
  last_backup_at: z.string().nullable(),
  last_backup_checksum: z.string().nullable(),
  deleted_at: z.string().nullable(),
});

export const R14F18SecurityAuditLedgerSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  vault_scope: z.string().min(1).max(128),
  action: z.string().min(1).max(64),
  ciphertext_b64: z.string().min(1),
  iv_b64: z.string().min(1).max(64),
  auth_tag_b64: z.string().min(1).max(64),
  prev_hash: z.string().length(64),
  entry_hash: z.string().length(64),
  status: z.enum(['sealed', 'verified', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  audit_checksum: z.string().length(64).nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  actor_id: z.string().uuid(),
  key_version: z.coerce.number().int().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  deleted_at: z.string().nullable(),
});

export const R14F19OnboardingProgressSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  source_platform: z.string().min(1).max(64),
  template_id: z.string().min(1).max(128),
  current_step: z.number().int().positive(),
  imported_records_count: z.number().int().min(0),
  status: z.enum(['in_progress', 'completed', 'failed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  request_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  completed_steps: z.array(z.string()).nullable(),
  failed_records_count: z.coerce.number().int().nullable(),
  import_summary: z.record(z.string(), z.unknown()).nullable(),
  session_name: z.string().nullable(),
  template_config: z.record(z.string(), z.unknown()).nullable(),
  total_steps: z.coerce.number().int().nullable(),
  deleted_at: z.string().nullable(),
  legacy_step: z.string(),
});

export const R14F20BillingEntitlementSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  plan_tier: z.string().min(1).max(64),
  meter_name: z.string().min(1).max(64),
  quota_limit: z.number().int().min(0),
  usage_consumed: z.number().int().min(0),
  status: z.enum([
    'active',
    'quota_exceeded',
    'past_due',
    'suspended',
    'deleted',
  ]),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  request_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  billing_cycle: z.string().nullable(),
  currency: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  stripe_customer_id: z.string().nullable(),
  stripe_subscription_id: z.string().nullable(),
  unit_price_cents: z.coerce.number().int().nullable(),
  deleted_at: z.string().nullable(),
});

export type R14F16ApiKeyGrant = z.infer<typeof R14F16ApiKeyGrantSchema>;
export type R14F17StoragePartition = z.infer<
  typeof R14F17StoragePartitionSchema
>;
export type R14F18SecurityAuditLedger = z.infer<
  typeof R14F18SecurityAuditLedgerSchema
>;
export type R14F19OnboardingProgress = z.infer<
  typeof R14F19OnboardingProgressSchema
>;
export type R14F20BillingEntitlement = z.infer<
  typeof R14F20BillingEntitlementSchema
>;
