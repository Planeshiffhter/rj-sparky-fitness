-- Batch 16 Production Tables (R14-F76..R14-F80, Issue #2 — Final Batch)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_whitelabel_gyms_f76 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  gym_brand_name VARCHAR(255) NOT NULL,
  custom_domain VARCHAR(255) NOT NULL,
  theme_primary_hex VARCHAR(16) NOT NULL DEFAULT '#0F766E',
  r22_tenant_isolated BOOLEAN NOT NULL DEFAULT TRUE,
  pwa_wrapper_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  active_white_label_gyms_count INTEGER NOT NULL DEFAULT 320 CHECK (active_white_label_gyms_count >= 0),
  monthly_fee_usd NUMERIC(10,2) NOT NULL DEFAULT 299.00 CHECK (monthly_fee_usd >= 0),
  brand_digest CHAR(64) NOT NULL,
  domain_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f76_whitelabel_gym_tenant_idem
  ON public.rj_sparky_fitness_whitelabel_gyms_f76 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f76_whitelabel_gym_tenant_active
  ON public.rj_sparky_fitness_whitelabel_gyms_f76 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_population_benchmarks_f77 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  cohort_segment VARCHAR(128) NOT NULL,
  epsilon_dp_budget NUMERIC(5,3) NOT NULL CHECK (epsilon_dp_budget > 0 AND epsilon_dp_budget <= 1.0),
  opt_in_verified BOOLEAN NOT NULL DEFAULT TRUE,
  active_ent_contracts_count INTEGER NOT NULL DEFAULT 12 CHECK (active_ent_contracts_count >= 0),
  benchmark_metric_value NUMERIC(10,3) NOT NULL,
  benchmark_digest CHAR(64) NOT NULL,
  dp_proof_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f77_pop_bench_tenant_idem
  ON public.rj_sparky_fitness_population_benchmarks_f77 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f77_pop_bench_tenant_active
  ON public.rj_sparky_fitness_population_benchmarks_f77 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_ergonomic_microbreaks_f78 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  drill_name VARCHAR(255) NOT NULL,
  local_only_idle_detection BOOLEAN NOT NULL DEFAULT TRUE,
  calendar_quiet_hours_respected BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_b2b_dau_pct NUMERIC(5,2) NOT NULL DEFAULT 70.00 CHECK (weekly_b2b_dau_pct >= 0 AND weekly_b2b_dau_pct <= 100),
  break_duration_seconds INTEGER NOT NULL DEFAULT 120 CHECK (break_duration_seconds > 0),
  drill_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'scheduled',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f78_ergonomic_tenant_idem
  ON public.rj_sparky_fitness_ergonomic_microbreaks_f78 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f78_ergonomic_tenant_active
  ON public.rj_sparky_fitness_ergonomic_microbreaks_f78 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_openweight_economics_f79 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  model_id VARCHAR(128) NOT NULL,
  weight_license VARCHAR(64) NOT NULL DEFAULT 'Apache-2.0',
  gpu_tier VARCHAR(32) NOT NULL,
  cost_per_active_user_usd NUMERIC(8,4) NOT NULL CHECK (cost_per_active_user_usd >= 0),
  gross_margin_pct NUMERIC(5,2) NOT NULL CHECK (gross_margin_pct >= 0 AND gross_margin_pct <= 100),
  qwen3_guard_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  economics_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'approved',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f79_openweight_econ_tenant_idem
  ON public.rj_sparky_fitness_openweight_economics_f79 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f79_openweight_econ_tenant_active
  ON public.rj_sparky_fitness_openweight_economics_f79 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_autonomous_nl_exec_f80 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  tool_action VARCHAR(64) NOT NULL,
  natural_language_intent TEXT NOT NULL,
  r38_private_model_routed BOOLEAN NOT NULL DEFAULT TRUE,
  r03_durable_cron_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  execution_latency_ms INTEGER NOT NULL CHECK (execution_latency_ms >= 0),
  exec_digest CHAR(64) NOT NULL,
  execution_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'executed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f80_autonomous_nl_tenant_idem
  ON public.rj_sparky_fitness_autonomous_nl_exec_f80 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f80_autonomous_nl_tenant_active
  ON public.rj_sparky_fitness_autonomous_nl_exec_f80 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
