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
  deleted_at: z.string().nullable(),
});

export const R14F12McpToolInvocationSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  tool_name: z.string().min(1).max(128),
  schema_version: z.string().min(1).max(32),
  approval_status: z.enum([
    'pending_approval',
    'approved',
    'rejected',
    'not_required',
    'pending',
  ]),
  capability_scope: z.string().min(1).max(64),
  latency_ms: z.number().min(0),
  status: z.enum(['queued', 'executed', 'blocked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  request_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  actor_id: z.string().uuid(),
  approval_reason: z.string().nullable(),
  approved_by: z.string().uuid().nullable(),
  cloud_event_id: z.string().nullable(),
  execution_status: z.string().nullable(),
  input_payload: z.record(z.string(), z.unknown()).nullable(),
  output_payload: z.record(z.string(), z.unknown()).nullable(),
  requires_human_approval: z.boolean(),
  schema_hash: z.string().nullable(),
  tool_version: z.string().nullable(),
  deleted_at: z.string().nullable(),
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
    'delivered',
    'failed',
    'dead_letter',
    'deleted',
  ]),
  attempt_count: z.number().int().min(0),
  version: z.number().int().min(1),
  cloudevent_envelope: z.record(z.string(), z.unknown()),
  payload_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  event_subject: z.string().nullable(),
  workflow_target: z.string().nullable(),
  last_error: z.string().nullable(),
  dispatched_at: z.string().nullable(),
  deleted_at: z.string().nullable(),
});

export const R14F14SearchSyncCheckpointSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  index_name: z.string().min(1).max(128),
  last_synced_cursor: z.string().max(255),
  bm25_weight: z.number().min(0).max(1),
  vector_weight: z.number().min(0).max(1),
  documents_indexed: z.number().int().min(0),
  status: z.enum(['synced', 'syncing', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  payload_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  collection_namespace: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  vector_dimensions: z.coerce.number().int().nullable(),
  deleted_at: z.string().nullable(),
});

export const R14F15CiQualitySnapshotSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  suite_name: z.string().min(1).max(128),
  commit_sha: z.string().min(1).max(64),
  tests_total: z.number().int().min(0),
  tests_passed: z.number().int().min(0),
  tests_failed: z.number().int().min(0),
  runtime_ms: z.number().int().min(0),
  status: z.enum(['passed', 'failed', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  request_hash: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  branch: z.string().nullable(),
  contract_violations: z.coerce.number().int().nullable(),
  coverage_pct: z.coerce.number().nullable(),
  environment: z.string().nullable(),
  error_rate_pct: z.coerce.number().nullable(),
  metrics: z.record(z.string(), z.unknown()).nullable(),
  p95_latency_ms: z.coerce.number().nullable(),
  regression_count: z.coerce.number().int().nullable(),
  tests_skipped: z.coerce.number().int().nullable(),
  deleted_at: z.string().nullable(),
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
