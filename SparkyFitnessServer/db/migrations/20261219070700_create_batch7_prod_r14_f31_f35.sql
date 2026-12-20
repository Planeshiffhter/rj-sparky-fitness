-- Batch 7 Production Tables (R14-F31..R14-F35)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_deployment_release_meta_f31 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  release_tag VARCHAR(64) NOT NULL,
  helm_chart_version VARCHAR(64) NOT NULL DEFAULT '1.0.0',
  bundle_sha256 CHAR(64) NOT NULL,
  cold_boot_sec INTEGER NOT NULL DEFAULT 45 CHECK (cold_boot_sec >= 0),
  airgapped_verified BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(32) NOT NULL DEFAULT 'reconciled',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f31_deploy_meta_tenant_idem
  ON public.rj_sparky_fitness_deployment_release_meta_f31 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f31_deploy_meta_tenant_active
  ON public.rj_sparky_fitness_deployment_release_meta_f31 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_installed_extensions_f32 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plugin_slug VARCHAR(128) NOT NULL,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  manifest_hmac CHAR(64) NOT NULL,
  cold_start_ms INTEGER NOT NULL DEFAULT 10 CHECK (cold_start_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f32_extensions_tenant_idem
  ON public.rj_sparky_fitness_installed_extensions_f32 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f32_extensions_tenant_active
  ON public.rj_sparky_fitness_installed_extensions_f32 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_i18n_override_bundles_f33 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  locale_code VARCHAR(32) NOT NULL,
  direction VARCHAR(8) NOT NULL DEFAULT 'ltr',
  region_compliance_profile VARCHAR(64) NOT NULL DEFAULT 'gdpr',
  bundle_gzip_bytes INTEGER NOT NULL DEFAULT 4096 CHECK (bundle_gzip_bytes >= 0),
  bundle_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f33_i18n_bundles_tenant_idem
  ON public.rj_sparky_fitness_i18n_override_bundles_f33 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f33_i18n_bundles_tenant_active
  ON public.rj_sparky_fitness_i18n_override_bundles_f33 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_mobile_sync_cursors_f34 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_key VARCHAR(128) NOT NULL,
  cursor_token VARCHAR(160) NOT NULL,
  pending_mutations INTEGER NOT NULL DEFAULT 0 CHECK (pending_mutations >= 0),
  lighthouse_pwa_score INTEGER NOT NULL DEFAULT 98 CHECK (lighthouse_pwa_score >= 0 AND lighthouse_pwa_score <= 100),
  push_endpoint_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f34_mobile_cursors_tenant_idem
  ON public.rj_sparky_fitness_mobile_sync_cursors_f34 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f34_mobile_cursors_tenant_active
  ON public.rj_sparky_fitness_mobile_sync_cursors_f34 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_autonomous_agent_runs_f35 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plan_key VARCHAR(160) NOT NULL,
  max_steps INTEGER NOT NULL DEFAULT 10 CHECK (max_steps >= 1 AND max_steps <= 25),
  steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  plan_digest CHAR(64) NOT NULL,
  spinup_ms INTEGER NOT NULL DEFAULT 400 CHECK (spinup_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'ready',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f35_agent_runs_tenant_idem
  ON public.rj_sparky_fitness_autonomous_agent_runs_f35 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f35_agent_runs_tenant_active
  ON public.rj_sparky_fitness_autonomous_agent_runs_f35 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
