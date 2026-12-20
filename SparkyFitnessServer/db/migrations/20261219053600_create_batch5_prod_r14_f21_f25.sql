-- Batch 5 Production Tables (R14-F21..R14-F25)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_perf_benchmark_runs_f21 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  route_key VARCHAR(160) NOT NULL,
  singleflight_key VARCHAR(160) NOT NULL,
  baseline_p95_ms INTEGER NOT NULL CHECK (baseline_p95_ms > 0),
  observed_p95_ms INTEGER NOT NULL CHECK (observed_p95_ms >= 0),
  cache_ttl_sec INTEGER NOT NULL DEFAULT 60 CHECK (cache_ttl_sec >= 0),
  cache_etag CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'optimal',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f21_perf_runs_tenant_idem
  ON public.rj_sparky_fitness_perf_benchmark_runs_f21 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f21_perf_runs_tenant_active
  ON public.rj_sparky_fitness_perf_benchmark_runs_f21 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_collab_crdt_snapshots_f22 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  document_key VARCHAR(160) NOT NULL,
  state_vector_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  delta_payload_b64 TEXT NOT NULL,
  delta_hmac CHAR(64) NOT NULL,
  active_editors_count INTEGER NOT NULL DEFAULT 1 CHECK (active_editors_count >= 0),
  propagation_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (propagation_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f22_crdt_snapshots_tenant_idem
  ON public.rj_sparky_fitness_collab_crdt_snapshots_f22 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f22_crdt_snapshots_tenant_active
  ON public.rj_sparky_fitness_collab_crdt_snapshots_f22 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_report_schedules_f23 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  dashboard_slug VARCHAR(160) NOT NULL,
  cron_expression VARCHAR(64) NOT NULL DEFAULT '0 8 * * 1',
  embed_token_jti VARCHAR(128) NOT NULL,
  embed_token_hash CHAR(64) NOT NULL,
  render_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (render_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f23_report_schedules_tenant_idem
  ON public.rj_sparky_fitness_report_schedules_f23 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f23_report_schedules_tenant_active
  ON public.rj_sparky_fitness_report_schedules_f23 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_document_export_jobs_f24 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  template_id VARCHAR(128) NOT NULL,
  pdfa_profile VARCHAR(32) NOT NULL DEFAULT 'PDF/A-2b',
  artifact_sha256 CHAR(64) NOT NULL,
  render_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (render_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f24_export_jobs_tenant_idem
  ON public.rj_sparky_fitness_document_export_jobs_f24 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f24_export_jobs_tenant_active
  ON public.rj_sparky_fitness_document_export_jobs_f24 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_experiment_assignments_f25 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  flag_key VARCHAR(128) NOT NULL,
  subject_key VARCHAR(160) NOT NULL,
  rollout_percentage INTEGER NOT NULL DEFAULT 0 CHECK (rollout_percentage >= 0 AND rollout_percentage <= 100),
  bucket_value INTEGER NOT NULL CHECK (bucket_value >= 0 AND bucket_value < 10000),
  assigned_variant VARCHAR(64) NOT NULL DEFAULT 'control',
  eval_latency_us INTEGER NOT NULL DEFAULT 0 CHECK (eval_latency_us >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f25_experiments_tenant_idem
  ON public.rj_sparky_fitness_experiment_assignments_f25 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f25_experiments_tenant_active
  ON public.rj_sparky_fitness_experiment_assignments_f25 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
