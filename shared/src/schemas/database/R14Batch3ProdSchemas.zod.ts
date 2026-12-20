import { z } from 'zod';

export const R14F11TelemetrySloWindowSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  service_name: z.string().min(1).max(128),
  window_start: z.string(),
  window_end: z.string(),
  request_count: z.number().int().min(0),
  error_count: z.number().int().min(0),
  p95_latency_ms: z.number().min(0),
  sampled_rate: z.number().min(0).max(1),
  anomaly_detected: z.boolean(),
  status: z.enum(['active', 'degraded', 'closed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F12McpToolInvocationSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  tool_name: z.string().min(1).max(128),
  schema_version: z.string().min(1).max(32),
  approval_status: z.enum(['pending_approval', 'approved', 'rejected']),
  capability_scope: z.string().min(1).max(64),
  latency_ms: z.number().min(0),
  status: z.enum(['queued', 'executed', 'blocked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F13CloudEventsOutboxSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  event_type: z.string().min(1).max(160),
  event_source: z.string().min(1).max(200),
  dispatch_status: z.enum([
    'pending',
    'dispatched',
    'failed',
    'dead_letter',
    'deleted',
  ]),
  retry_count: z.number().int().min(0),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F14SearchSyncCheckpointSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  index_name: z.string().min(1).max(128),
  cursor_token: z.string().max(255),
  bm25_weight: z.number().min(0).max(1),
  vector_weight: z.number().min(0).max(1),
  indexed_docs_count: z.number().int().min(0),
  status: z.enum(['synced', 'syncing', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export const R14F15CiQualitySnapshotSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  suite_name: z.string().min(1).max(128),
  git_commit_sha: z.string().min(1).max(64),
  tests_total: z.number().int().min(0),
  tests_passed: z.number().int().min(0),
  tests_failed: z.number().int().min(0),
  runtime_ms: z.number().int().min(0),
  status: z.enum(['passed', 'failed', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
});

export type R14F11TelemetrySloWindow = z.infer<
  typeof R14F11TelemetrySloWindowSchema
>;
export type R14F12McpToolInvocation = z.infer<
  typeof R14F12McpToolInvocationSchema
>;
export type R14F13CloudEventsOutbox = z.infer<
  typeof R14F13CloudEventsOutboxSchema
>;
export type R14F14SearchSyncCheckpoint = z.infer<
  typeof R14F14SearchSyncCheckpointSchema
>;
export type R14F15CiQualitySnapshot = z.infer<
  typeof R14F15CiQualitySnapshotSchema
>;
