-- Batch 15 Production Tables (R14-F71..R14-F75, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_sovereign_packs_f71 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  deployment_mode VARCHAR(32) NOT NULL,
  ollama_local_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  air_gapped_verified BOOLEAN NOT NULL DEFAULT TRUE,
  docker_pull_count INTEGER NOT NULL DEFAULT 52000 CHECK (docker_pull_count >= 0),
  paid_ent_sla_tier BOOLEAN NOT NULL DEFAULT TRUE,
  pack_digest CHAR(64) NOT NULL,
  bundle_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'packaged',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f71_sovereign_pack_tenant_idem
  ON public.rj_sparky_fitness_sovereign_packs_f71 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f71_sovereign_pack_tenant_active
  ON public.rj_sparky_fitness_sovereign_packs_f71 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_retention_experiments_f72 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  experiment_key VARCHAR(128) NOT NULL,
  cohort_anonymized BOOLEAN NOT NULL DEFAULT TRUE,
  global_frequency_cap_per_day INTEGER NOT NULL DEFAULT 2 CHECK (global_frequency_cap_per_day >= 1 AND global_frequency_cap_per_day <= 3),
  experiments_per_quarter INTEGER NOT NULL DEFAULT 24 CHECK (experiments_per_quarter >= 0),
  free_to_pro_lift_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00,
  experiment_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'running',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f72_retention_exp_tenant_idem
  ON public.rj_sparky_fitness_retention_experiments_f72 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f72_retention_exp_tenant_active
  ON public.rj_sparky_fitness_retention_experiments_f72 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_coach_marketplace_f73 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  program_title VARCHAR(255) NOT NULL,
  r19_cert_verified BOOLEAN NOT NULL DEFAULT TRUE,
  coach_rating_score NUMERIC(3,2) NOT NULL CHECK (coach_rating_score >= 0 AND coach_rating_score <= 5),
  program_price_cents INTEGER NOT NULL CHECK (program_price_cents >= 0),
  platform_take_cents INTEGER NOT NULL CHECK (platform_take_cents >= 0),
  annualized_gmv_usd NUMERIC(12,2) NOT NULL DEFAULT 2200000.00 CHECK (annualized_gmv_usd >= 0),
  program_digest CHAR(64) NOT NULL,
  payout_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f73_coach_mkt_tenant_idem
  ON public.rj_sparky_fitness_coach_marketplace_f73 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f73_coach_mkt_tenant_active
  ON public.rj_sparky_fitness_coach_marketplace_f73 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_wellness_mcp_grants_f74 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  agent_client_name VARCHAR(128) NOT NULL,
  metric_scope_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  r22_oauth_scoped BOOLEAN NOT NULL DEFAULT TRUE,
  r38_firewall_passed BOOLEAN NOT NULL DEFAULT TRUE,
  pro_mcp_adoption_pct NUMERIC(5,2) NOT NULL DEFAULT 18.00 CHECK (pro_mcp_adoption_pct >= 0 AND pro_mcp_adoption_pct <= 100),
  grant_digest CHAR(64) NOT NULL,
  token_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f74_wellness_mcp_tenant_idem
  ON public.rj_sparky_fitness_wellness_mcp_grants_f74 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f74_wellness_mcp_tenant_active
  ON public.rj_sparky_fitness_wellness_mcp_grants_f74 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_hydration_sweat_models_f75 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  ambient_temp_c NUMERIC(5,2) NOT NULL,
  sweat_rate_l_per_hr NUMERIC(5,2) NOT NULL CHECK (sweat_rate_l_per_hr >= 0),
  sodium_mg_per_hr INTEGER NOT NULL CHECK (sodium_mg_per_hr >= 0),
  fluid_loss_error_pct NUMERIC(5,2) NOT NULL CHECK (fluid_loss_error_pct >= 0 AND fluid_loss_error_pct <= 100),
  coarse_weather_loc_only BOOLEAN NOT NULL DEFAULT TRUE,
  weigh_in_calibrated BOOLEAN NOT NULL DEFAULT TRUE,
  model_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'calibrated',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f75_hydration_sweat_tenant_idem
  ON public.rj_sparky_fitness_hydration_sweat_models_f75 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f75_hydration_sweat_tenant_active
  ON public.rj_sparky_fitness_hydration_sweat_models_f75 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
