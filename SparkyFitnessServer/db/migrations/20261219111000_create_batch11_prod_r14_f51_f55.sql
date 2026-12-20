-- Batch 11 Production Tables (R14-F51..R14-F55, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_hr_wellness_roi_f51 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  org_unit_label VARCHAR(255) NOT NULL,
  cohort_size INTEGER NOT NULL CHECK (cohort_size >= 10),
  burnout_risk_index NUMERIC(5,2) NOT NULL CHECK (burnout_risk_index >= 0 AND burnout_risk_index <= 100),
  projected_nrr_pct NUMERIC(5,2) NOT NULL DEFAULT 125.00 CHECK (projected_nrr_pct >= 0),
  estimated_roi_bps INTEGER NOT NULL DEFAULT 18500 CHECK (estimated_roi_bps >= 0),
  aggregate_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f51_hr_roi_tenant_idem
  ON public.rj_sparky_fitness_hr_wellness_roi_f51 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f51_hr_roi_tenant_active
  ON public.rj_sparky_fitness_hr_wellness_roi_f51 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_cycle_synced_plans_f52 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  cycle_phase VARCHAR(32) NOT NULL,
  intensity_multiplier NUMERIC(4,2) NOT NULL CHECK (intensity_multiplier >= 0.50 AND intensity_multiplier <= 1.25),
  e2ee_cipher_algo VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  ciphertext_digest CHAR(64) NOT NULL,
  retention_lift_pct NUMERIC(5,2) NOT NULL DEFAULT 28.00 CHECK (retention_lift_pct >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f52_cycle_plans_tenant_idem
  ON public.rj_sparky_fitness_cycle_synced_plans_f52 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f52_cycle_plans_tenant_active
  ON public.rj_sparky_fitness_cycle_synced_plans_f52 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_healthspan_scores_f53 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  vo2max_ml_kg_min NUMERIC(5,2) NOT NULL CHECK (vo2max_ml_kg_min > 0),
  hrv_ms INTEGER NOT NULL CHECK (hrv_ms >= 0),
  sleep_hours NUMERIC(4,2) NOT NULL CHECK (sleep_hours >= 0 AND sleep_hours <= 24),
  strength_index NUMERIC(5,2) NOT NULL CHECK (strength_index >= 0 AND strength_index <= 100),
  pace_of_aging NUMERIC(4,2) NOT NULL CHECK (pace_of_aging >= 0.50 AND pace_of_aging <= 1.50),
  healthspan_score INTEGER NOT NULL CHECK (healthspan_score >= 0 AND healthspan_score <= 100),
  monthly_view_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 80.00 CHECK (monthly_view_rate_pct >= 0 AND monthly_view_rate_pct <= 100),
  peer_reviewed_formula_ref VARCHAR(255) NOT NULL,
  wellness_disclaimer VARCHAR(128) NOT NULL DEFAULT 'non_diagnostic_wellness_only',
  longevity_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'computed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f53_healthspan_tenant_idem
  ON public.rj_sparky_fitness_healthspan_scores_f53 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f53_healthspan_tenant_active
  ON public.rj_sparky_fitness_healthspan_scores_f53 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_fhir_r4_exports_f54 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  target_clinic_label VARCHAR(255) NOT NULL,
  export_mode VARCHAR(32) NOT NULL DEFAULT 'read_only_export',
  explicit_user_consent BOOLEAN NOT NULL DEFAULT TRUE,
  resource_count INTEGER NOT NULL CHECK (resource_count >= 1),
  fhir_r4_valid BOOLEAN NOT NULL DEFAULT TRUE,
  bundle_digest CHAR(64) NOT NULL,
  export_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'exported',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f54_fhir_exports_tenant_idem
  ON public.rj_sparky_fitness_fhir_r4_exports_f54 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f54_fhir_exports_tenant_active
  ON public.rj_sparky_fitness_fhir_r4_exports_f54 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_offline_sqlite_syncs_f55 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_label VARCHAR(255) NOT NULL,
  device_cache_encrypted BOOLEAN NOT NULL DEFAULT TRUE,
  crdt_merge_strategy VARCHAR(32) NOT NULL DEFAULT 'set_lww_crdt',
  merged_set_count INTEGER NOT NULL CHECK (merged_set_count >= 0),
  lost_sets_count INTEGER NOT NULL DEFAULT 0 CHECK (lost_sets_count >= 0),
  delta_checksum CHAR(64) NOT NULL,
  sync_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f55_offline_syncs_tenant_idem
  ON public.rj_sparky_fitness_offline_sqlite_syncs_f55 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f55_offline_syncs_tenant_active
  ON public.rj_sparky_fitness_offline_sqlite_syncs_f55 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
