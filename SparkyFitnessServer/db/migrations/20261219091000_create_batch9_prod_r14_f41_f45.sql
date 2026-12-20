-- Batch 9 Production Tables (R14-F41..R14-F45, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_kalman_tdee_estimates_f41 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  window_days INTEGER NOT NULL DEFAULT 14 CHECK (window_days >= 1 AND window_days <= 90),
  observed_weight_kg NUMERIC(6,2) NOT NULL CHECK (observed_weight_kg > 0),
  avg_intake_kcal INTEGER NOT NULL CHECK (avg_intake_kcal >= 0),
  estimated_tdee_kcal INTEGER NOT NULL CHECK (estimated_tdee_kcal >= 0),
  kalman_error_kcal INTEGER NOT NULL DEFAULT 25 CHECK (kalman_error_kcal >= 0),
  interpolated_days INTEGER NOT NULL DEFAULT 0 CHECK (interpolated_days >= 0),
  state_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'converged',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f41_kalman_tdee_tenant_idem
  ON public.rj_sparky_fitness_kalman_tdee_estimates_f41 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f41_kalman_tdee_tenant_active
  ON public.rj_sparky_fitness_kalman_tdee_estimates_f41 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_wearable_hub_syncs_f42 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  oauth_token_sha256 CHAR(64) NOT NULL,
  records_ingested INTEGER NOT NULL DEFAULT 0 CHECK (records_ingested >= 0),
  sync_uptime_bps INTEGER NOT NULL DEFAULT 9950 CHECK (sync_uptime_bps >= 0 AND sync_uptime_bps <= 10000),
  webhook_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f42_wearable_hub_tenant_idem
  ON public.rj_sparky_fitness_wearable_hub_syncs_f42 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f42_wearable_hub_tenant_active
  ON public.rj_sparky_fitness_wearable_hub_syncs_f42 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_readiness_strain_scores_f43 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_class VARCHAR(32) NOT NULL DEFAULT 'watch',
  hrv_ms INTEGER NOT NULL CHECK (hrv_ms >= 0),
  rhr_bpm INTEGER NOT NULL CHECK (rhr_bpm >= 25 AND rhr_bpm <= 220),
  sleep_hours NUMERIC(4,2) NOT NULL CHECK (sleep_hours >= 0 AND sleep_hours <= 24),
  readiness_score INTEGER NOT NULL CHECK (readiness_score >= 0 AND readiness_score <= 100),
  strain_score NUMERIC(4,1) NOT NULL CHECK (strain_score >= 0 AND strain_score <= 21),
  wellness_disclaimer VARCHAR(128) NOT NULL DEFAULT 'non_medical_wellness_only',
  baseline_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'calibrated',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f43_readiness_strain_tenant_idem
  ON public.rj_sparky_fitness_readiness_strain_scores_f43 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f43_readiness_strain_tenant_active
  ON public.rj_sparky_fitness_readiness_strain_scores_f43 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_barcode_label_scans_f44 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  barcode_gtin VARCHAR(32) NOT NULL,
  source_catalog VARCHAR(32) NOT NULL DEFAULT 'openfoodfacts',
  product_name VARCHAR(255) NOT NULL,
  calories_kcal INTEGER NOT NULL CHECK (calories_kcal >= 0),
  protein_g NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (protein_g >= 0),
  scan_latency_ms INTEGER NOT NULL DEFAULT 120 CHECK (scan_latency_ms >= 0),
  cache_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'logged',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f44_barcode_scans_tenant_idem
  ON public.rj_sparky_fitness_barcode_label_scans_f44 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f44_barcode_scans_tenant_active
  ON public.rj_sparky_fitness_barcode_label_scans_f44 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_multimodal_meal_logs_f45 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  input_modality VARCHAR(32) NOT NULL DEFAULT 'plate_photo',
  locale_code VARCHAR(32) NOT NULL DEFAULT 'en-US',
  estimated_grams INTEGER NOT NULL CHECK (estimated_grams >= 1),
  estimated_kcal INTEGER NOT NULL CHECK (estimated_kcal >= 0),
  log_latency_ms INTEGER NOT NULL DEFAULT 1800 CHECK (log_latency_ms >= 0),
  ephemeral_media_purged BOOLEAN NOT NULL DEFAULT TRUE,
  media_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'logged',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f45_multimodal_meals_tenant_idem
  ON public.rj_sparky_fitness_multimodal_meal_logs_f45 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f45_multimodal_meals_tenant_active
  ON public.rj_sparky_fitness_multimodal_meal_logs_f45 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
