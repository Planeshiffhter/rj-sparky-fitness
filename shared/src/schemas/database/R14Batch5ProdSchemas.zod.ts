import { z } from 'zod';

export const R14F21PerfBenchmarkRunSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  route_key: z.string().min(1).max(160),
  singleflight_key: z.string().min(1).max(160),
  baseline_p95_ms: z.number().int().positive(),
  observed_p95_ms: z.number().int().min(0),
  cache_ttl_sec: z.number().int().min(0),
  cache_etag: z.string().length(64),
  status: z.enum(['optimal', 'sla_breach', 'bypassed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F22CrdtSnapshotSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  document_key: z.string().min(1).max(160),
  state_vector_json: z.record(z.string(), z.unknown()),
  delta_payload_b64: z.string().min(1),
  delta_hmac: z.string().length(64),
  active_editors_count: z.number().int().min(0),
  propagation_p95_ms: z.number().int().min(0),
  status: z.enum(['synced', 'converging', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F23ReportScheduleSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  dashboard_slug: z.string().min(1).max(160),
  cron_expression: z.string().min(1).max(64),
  embed_token_jti: z.string().min(1).max(128),
  embed_token_hash: z.string().length(64),
  render_p95_ms: z.number().int().min(0),
  status: z.enum(['active', 'paused', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F24DocumentExportJobSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  template_id: z.string().min(1).max(128),
  pdfa_profile: z.string().min(1).max(32),
  artifact_sha256: z.string().length(64),
  render_p95_ms: z.number().int().min(0),
  status: z.enum(['queued', 'rendering', 'completed', 'failed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F25ExperimentAssignmentSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  flag_key: z.string().min(1).max(128),
  subject_key: z.string().min(1).max(160),
  rollout_percentage: z.number().int().min(0).max(100),
  bucket_value: z.number().int().min(0).max(9999),
  assigned_variant: z.string().min(1).max(64),
  eval_latency_us: z.number().int().min(0),
  status: z.enum(['active', 'paused', 'archived', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F21PerfBenchmarkRun = z.infer<
  typeof R14F21PerfBenchmarkRunSchema
>;
export type R14F22CrdtSnapshot = z.infer<typeof R14F22CrdtSnapshotSchema>;
export type R14F23ReportSchedule = z.infer<typeof R14F23ReportScheduleSchema>;
export type R14F24DocumentExportJob = z.infer<
  typeof R14F24DocumentExportJobSchema
>;
export type R14F25ExperimentAssignment = z.infer<
  typeof R14F25ExperimentAssignmentSchema
>;
