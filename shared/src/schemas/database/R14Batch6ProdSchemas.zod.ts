import { z } from 'zod';

export const R14F26CommsDeliveryLogSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  direction: z.enum(['outbound', 'inbound']),
  recipient_hash: z.string().length(64),
  mta_sts_policy: z.enum(['enforce', 'testing', 'none']),
  dkim_signature_hmac: z.string().length(64),
  enqueue_latency_ms: z.number().int().min(0),
  status: z.enum(['enqueued', 'delivered', 'bounced', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F27EnterpriseScimSyncSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  idp_protocol: z.enum(['saml', 'oidc']),
  scim_group_external_id: z.string().min(1).max(160),
  rebac_tuples_json: z.array(z.record(z.string(), z.unknown())),
  propagation_ms: z.number().int().min(0),
  prev_hash: z.string().length(64),
  entry_hash: z.string().length(64),
  status: z.enum(['synced', 'sla_breach', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F28GraphSyncEntitySchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  entity_key: z.string().min(1).max(160),
  entity_type: z.string().min(1).max(64),
  edges_json: z.array(z.record(z.string(), z.unknown())),
  graph_digest: z.string().length(64),
  query_p95_ms: z.number().int().min(0),
  status: z.enum(['indexed', 'sla_breach', 'stale', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F29AudioMediaSessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  locale_code: z.string().min(2).max(32),
  codec: z.enum(['opus', 'pcm16']),
  vad_confidence: z.number().int().min(0).max(100),
  ttfa_ms: z.number().int().min(0),
  audio_manifest_sha256: z.string().length(64),
  status: z.enum(['streaming', 'completed', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F30OcrExtractionJobSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  ocr_engine: z.enum(['tesseract', 'surya', 'paddle', 'minicpm-v']),
  source_sha256: z.string().length(64),
  confidence_score: z.number().int().min(0).max(100),
  page_count: z.number().int().min(1),
  ms_per_page: z.number().int().min(0),
  status: z.enum(['queued', 'completed', 'escalated', 'failed', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F26CommsDeliveryLog = z.infer<
  typeof R14F26CommsDeliveryLogSchema
>;
export type R14F27EnterpriseScimSync = z.infer<
  typeof R14F27EnterpriseScimSyncSchema
>;
export type R14F28GraphSyncEntity = z.infer<typeof R14F28GraphSyncEntitySchema>;
export type R14F29AudioMediaSession = z.infer<
  typeof R14F29AudioMediaSessionSchema
>;
export type R14F30OcrExtractionJob = z.infer<
  typeof R14F30OcrExtractionJobSchema
>;
