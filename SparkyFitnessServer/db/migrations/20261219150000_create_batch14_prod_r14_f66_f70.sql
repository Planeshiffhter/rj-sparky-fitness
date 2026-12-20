-- Batch 14 Production Tables (R14-F66..R14-F70, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_fit_wrapped_reels_f66 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  recap_month VARCHAR(16) NOT NULL,
  aspect_ratio VARCHAR(16) NOT NULL DEFAULT '9:16',
  social_share_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 20.00 CHECK (social_share_rate_pct >= 0 AND social_share_rate_pct <= 100),
  opt_in_anonymized_share BOOLEAN NOT NULL DEFAULT TRUE,
  spot_k8s_batched BOOLEAN NOT NULL DEFAULT TRUE,
  r38_highlight_script_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  reel_digest CHAR(64) NOT NULL,
  share_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'rendered',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f66_fit_wrapped_tenant_idem
  ON public.rj_sparky_fitness_fit_wrapped_reels_f66 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f66_fit_wrapped_tenant_active
  ON public.rj_sparky_fitness_fit_wrapped_reels_f66 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_regional_cuisine_graph_f67 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  region_code VARCHAR(32) NOT NULL,
  dish_name VARCHAR(255) NOT NULL,
  macro_accuracy_pct NUMERIC(5,2) NOT NULL CHECK (macro_accuracy_pct >= 0 AND macro_accuracy_pct <= 100),
  confidence_band_pct NUMERIC(5,2) NOT NULL CHECK (confidence_band_pct > 0 AND confidence_band_pct <= 50),
  community_verified BOOLEAN NOT NULL DEFAULT TRUE,
  r42_ontology_linked BOOLEAN NOT NULL DEFAULT TRUE,
  dish_graph_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'verified',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f67_regional_cuisine_tenant_idem
  ON public.rj_sparky_fitness_regional_cuisine_graph_f67 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f67_regional_cuisine_tenant_active
  ON public.rj_sparky_fitness_regional_cuisine_graph_f67 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_menu_macro_recs_f68 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  restaurant_label VARCHAR(255) NOT NULL,
  top_dish_recommendation VARCHAR(255) NOT NULL,
  monthly_usage_count INTEGER NOT NULL DEFAULT 3 CHECK (monthly_usage_count >= 0),
  ephemeral_image_purged BOOLEAN NOT NULL DEFAULT TRUE,
  r42_ingredient_fallback_used BOOLEAN NOT NULL DEFAULT FALSE,
  r38_swap_suggested BOOLEAN NOT NULL DEFAULT TRUE,
  menu_ocr_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'recommended',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f68_menu_macro_tenant_idem
  ON public.rj_sparky_fitness_menu_macro_recs_f68 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f68_menu_macro_tenant_active
  ON public.rj_sparky_fitness_menu_macro_recs_f68 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_glp1_protein_guard_f69 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  protein_g_per_kg NUMERIC(5,2) NOT NULL CHECK (protein_g_per_kg >= 0),
  resistance_sessions_per_week INTEGER NOT NULL DEFAULT 3 CHECK (resistance_sessions_per_week >= 0),
  non_prescribing_wellness_only BOOLEAN NOT NULL DEFAULT TRUE,
  r38_low_appetite_meals_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  guard_digest CHAR(64) NOT NULL,
  compliance_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'compliant',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f69_glp1_protein_tenant_idem
  ON public.rj_sparky_fitness_glp1_protein_guard_f69 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f69_glp1_protein_tenant_active
  ON public.rj_sparky_fitness_glp1_protein_guard_f69 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_injury_substitutions_f70 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  affected_joint VARCHAR(128) NOT NULL,
  pain_severity_score INTEGER NOT NULL CHECK (pain_severity_score >= 1 AND pain_severity_score <= 10),
  original_exercise VARCHAR(255) NOT NULL,
  substituted_exercise VARCHAR(255) NOT NULL,
  plan_continuity_pct NUMERIC(5,2) NOT NULL DEFAULT 88.00 CHECK (plan_continuity_pct >= 0 AND plan_continuity_pct <= 100),
  non_diagnostic_acknowledged BOOLEAN NOT NULL DEFAULT TRUE,
  doctor_referral_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  biomechanics_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'substituted',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f70_injury_sub_tenant_idem
  ON public.rj_sparky_fitness_injury_substitutions_f70 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f70_injury_sub_tenant_active
  ON public.rj_sparky_fitness_injury_substitutions_f70 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
