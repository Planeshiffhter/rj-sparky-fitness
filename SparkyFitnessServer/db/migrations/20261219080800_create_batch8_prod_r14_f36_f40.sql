-- Batch 8 Production Tables (R14-F36..R14-F40)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_regional_shard_directory_f36 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  home_region VARCHAR(32) NOT NULL,
  replica_regions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  geo_dns_target VARCHAR(255) NOT NULL,
  edge_ttfb_ms INTEGER NOT NULL DEFAULT 32 CHECK (edge_ttfb_ms >= 0),
  replication_lag_ms INTEGER NOT NULL DEFAULT 15 CHECK (replication_lag_ms >= 0),
  routing_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f36_regional_shards_tenant_idem
  ON public.rj_sparky_fitness_regional_shard_directory_f36 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f36_regional_shards_tenant_active
  ON public.rj_sparky_fitness_regional_shard_directory_f36 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_ecosystem_federation_links_f37 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  partner_org_slug VARCHAR(128) NOT NULL,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  negotiation_ms INTEGER NOT NULL DEFAULT 18 CHECK (negotiation_ms >= 0),
  handshake_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'linked',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f37_federation_links_tenant_idem
  ON public.rj_sparky_fitness_ecosystem_federation_links_f37 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f37_federation_links_tenant_active
  ON public.rj_sparky_fitness_ecosystem_federation_links_f37 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_standalone_web_profiles_f38 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  workspace_slug VARCHAR(128) NOT NULL,
  sso_mode VARCHAR(32) NOT NULL DEFAULT 'oidc',
  onboarding_sec INTEGER NOT NULL DEFAULT 60 CHECK (onboarding_sec >= 0),
  enabled_routes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  wcag_aa_verified BOOLEAN NOT NULL DEFAULT TRUE,
  shell_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'ready',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f38_standalone_web_tenant_idem
  ON public.rj_sparky_fitness_standalone_web_profiles_f38 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f38_standalone_web_tenant_active
  ON public.rj_sparky_fitness_standalone_web_profiles_f38 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_desktop_sync_sessions_f39 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_fingerprint_sha256 CHAR(64) NOT NULL,
  os_platform VARCHAR(32) NOT NULL DEFAULT 'macos',
  airgapped_mode BOOLEAN NOT NULL DEFAULT FALSE,
  pending_deltas INTEGER NOT NULL DEFAULT 0 CHECK (pending_deltas >= 0),
  sync_latency_ms INTEGER NOT NULL DEFAULT 85 CHECK (sync_latency_ms >= 0),
  vault_cipher VARCHAR(64) NOT NULL DEFAULT 'sqlcipher-aes-256',
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f39_desktop_sync_tenant_idem
  ON public.rj_sparky_fitness_desktop_sync_sessions_f39 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f39_desktop_sync_tenant_active
  ON public.rj_sparky_fitness_desktop_sync_sessions_f39 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_platform_integration_bindings_f40 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  platform_track VARCHAR(64) NOT NULL DEFAULT 'health_hipaa_vpc',
  sdk_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  participating_repos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  workflow_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  standalone_guaranteed BOOLEAN NOT NULL DEFAULT TRUE,
  bootstrap_ms INTEGER NOT NULL DEFAULT 140 CHECK (bootstrap_ms >= 0),
  contract_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'integrated',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f40_platform_bindings_tenant_idem
  ON public.rj_sparky_fitness_platform_integration_bindings_f40 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f40_platform_bindings_tenant_active
  ON public.rj_sparky_fitness_platform_integration_bindings_f40 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
