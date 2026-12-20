import { z } from 'zod';

export const R14F06HabitStreakSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  habit_name: z.string().min(1).max(200),
  category: z.string().min(1).max(64),
  current_streak: z.number().int().min(0),
  longest_streak: z.number().int().min(0),
  coaching_prompt: z.string(),
  rrf_score: z.number().min(0),
  status: z.enum(['active', 'paused', 'completed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F07OfflineWorkoutSyncSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  device_id: z.string().min(1).max(128),
  workout_title: z.string().min(1).max(200),
  offline_recorded_at: z.string(),
  sync_status: z.enum(['queued', 'synced', 'conflict', 'failed', 'deleted']),
  retry_count: z.number().int().min(0),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F08ZkHealthVaultSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  vault_label: z.string().min(1).max(200),
  capability_scope: z.string().min(1).max(64),
  key_version: z.number().int().min(1),
  ciphertext_b64: z.string().min(1),
  iv_b64: z.string().min(1).max(64),
  auth_tag_b64: z.string().min(1).max(64),
  status: z.enum(['sealed', 'rotated', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F09RebacPolicySchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  object_type: z.string().min(1).max(64),
  object_id: z.string().min(1).max(128),
  relation: z.string().min(1).max(64),
  subject_id: z.string().min(1).max(128),
  effect: z.enum(['allow', 'deny']),
  status: z.enum(['active', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F10AiRoutingTraceSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  task_type: z.string().min(1).max(64),
  selected_model: z.string().min(1).max(128),
  dlp_redactions_count: z.number().int().min(0),
  estimated_cost_microusd: z.number().int().min(0),
  latency_budget_ms: z.number().int().positive(),
  status: z.enum(['routed', 'fallback', 'blocked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export type R14F06HabitStreak = z.infer<typeof R14F06HabitStreakSchema>;
export type R14F07OfflineWorkoutSync = z.infer<
  typeof R14F07OfflineWorkoutSyncSchema
>;
export type R14F08ZkHealthVault = z.infer<typeof R14F08ZkHealthVaultSchema>;
export type R14F09RebacPolicy = z.infer<typeof R14F09RebacPolicySchema>;
export type R14F10AiRoutingTrace = z.infer<typeof R14F10AiRoutingTraceSchema>;
