-- Batch 6 Production Tables (R14-F26..R14-F30)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_comms_delivery_log_f26 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  direction VARCHAR(16) NOT NULL DEFAULT 'outbound',
  recipient_hash CHAR(64) NOT NULL,
  mta_sts_policy VARCHAR(32) NOT NULL DEFAULT 'enforce',
  dkim_signature_hmac CHAR(64) NOT NULL,
  enqueue_latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (enqueue_latency_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'enqueued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f26_comms_delivery_tenant_idem
  ON public.rj_sparky_fitness_comms_delivery_log_f26 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f26_comms_delivery_tenant_active
  ON public.rj_sparky_fitness_comms_delivery_log_f26 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_enterprise_scim_sync_f27 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  idp_protocol VARCHAR(16) NOT NULL DEFAULT 'oidc',
  scim_group_external_id VARCHAR(160) NOT NULL,
  rebac_tuples_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  propagation_ms INTEGER NOT NULL DEFAULT 0 CHECK (propagation_ms >= 0),
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f27_scim_sync_tenant_idem
  ON public.rj_sparky_fitness_enterprise_scim_sync_f27 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f27_scim_sync_tenant_active
  ON public.rj_sparky_fitness_enterprise_scim_sync_f27 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_graph_sync_entities_f28 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  entity_key VARCHAR(160) NOT NULL,
  entity_type VARCHAR(64) NOT NULL DEFAULT 'concept',
  edges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  graph_digest CHAR(64) NOT NULL,
  query_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (query_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'indexed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f28_graph_entities_tenant_idem
  ON public.rj_sparky_fitness_graph_sync_entities_f28 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f28_graph_entities_tenant_active
  ON public.rj_sparky_fitness_graph_sync_entities_f28 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_audio_media_sessions_f29 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  locale_code VARCHAR(32) NOT NULL DEFAULT 'en-US',
  codec VARCHAR(16) NOT NULL DEFAULT 'opus',
  vad_confidence INTEGER NOT NULL DEFAULT 95 CHECK (vad_confidence >= 0 AND vad_confidence <= 100),
  ttfa_ms INTEGER NOT NULL DEFAULT 0 CHECK (ttfa_ms >= 0),
  audio_manifest_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'streaming',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f29_audio_sessions_tenant_idem
  ON public.rj_sparky_fitness_audio_media_sessions_f29 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f29_audio_sessions_tenant_active
  ON public.rj_sparky_fitness_audio_media_sessions_f29 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_ocr_extraction_jobs_f30 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  ocr_engine VARCHAR(32) NOT NULL DEFAULT 'tesseract',
  source_sha256 CHAR(64) NOT NULL,
  confidence_score INTEGER NOT NULL DEFAULT 92 CHECK (confidence_score >= 0 AND confidence_score <= 100),
  page_count INTEGER NOT NULL DEFAULT 1 CHECK (page_count >= 1),
  ms_per_page INTEGER NOT NULL DEFAULT 0 CHECK (ms_per_page >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'completed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f30_ocr_jobs_tenant_idem
  ON public.rj_sparky_fitness_ocr_extraction_jobs_f30 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f30_ocr_jobs_tenant_active
  ON public.rj_sparky_fitness_ocr_extraction_jobs_f30 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
