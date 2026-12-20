-- Batch 3 Production Tables (R14-F11..R14-F15)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.r14_f11_telemetry_slo_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  service_name VARCHAR(128) NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  p95_latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p95_latency_ms >= 0),
  sampled_rate DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (sampled_rate >= 0 AND sampled_rate <= 1.0),
  anomaly_detected BOOLEAN NOT NULL DEFAULT false,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f11_telemetry_tenant_idem
  ON public.r14_f11_telemetry_slo_windows (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f11_telemetry_tenant_active
  ON public.r14_f11_telemetry_slo_windows (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f12_mcp_tool_invocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  tool_name VARCHAR(128) NOT NULL,
  schema_version VARCHAR(32) NOT NULL DEFAULT 'own20.mcp.v1',
  approval_status VARCHAR(32) NOT NULL DEFAULT 'pending_approval',
  capability_scope VARCHAR(64) NOT NULL DEFAULT 'mcp:invoke',
  latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f12_mcp_tenant_idem
  ON public.r14_f12_mcp_tool_invocations (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f12_mcp_tenant_active
  ON public.r14_f12_mcp_tool_invocations (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f13_cloudevents_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  event_type VARCHAR(160) NOT NULL,
  event_source VARCHAR(200) NOT NULL,
  dispatch_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f13_outbox_tenant_idem
  ON public.r14_f13_cloudevents_outbox (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f13_outbox_tenant_active
  ON public.r14_f13_cloudevents_outbox (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f14_search_sync_checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  index_name VARCHAR(128) NOT NULL,
  cursor_token VARCHAR(255) NOT NULL DEFAULT '',
  bm25_weight DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (bm25_weight >= 0 AND bm25_weight <= 1),
  vector_weight DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (vector_weight >= 0 AND vector_weight <= 1),
  indexed_docs_count INTEGER NOT NULL DEFAULT 0 CHECK (indexed_docs_count >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f14_search_tenant_idem
  ON public.r14_f14_search_sync_checkpoints (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f14_search_tenant_active
  ON public.r14_f14_search_sync_checkpoints (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f15_ci_quality_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  suite_name VARCHAR(128) NOT NULL,
  git_commit_sha VARCHAR(64) NOT NULL,
  tests_total INTEGER NOT NULL DEFAULT 0 CHECK (tests_total >= 0),
  tests_passed INTEGER NOT NULL DEFAULT 0 CHECK (tests_passed >= 0),
  tests_failed INTEGER NOT NULL DEFAULT 0 CHECK (tests_failed >= 0),
  runtime_ms INTEGER NOT NULL DEFAULT 0 CHECK (runtime_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'passed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f15_ci_tenant_idem
  ON public.r14_f15_ci_quality_snapshots (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f15_ci_tenant_active
  ON public.r14_f15_ci_quality_snapshots (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
