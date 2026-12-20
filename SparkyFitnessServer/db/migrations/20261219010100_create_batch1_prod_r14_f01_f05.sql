-- Batch 1 Exact-100% Production Migration (R14-F01 through R14-F05)
-- Part of #1 (R14-F01, R14-F02, R14-F03, R14-F04, R14-F05)

-- R14-F01: AI Macro & Barcode Nutrition Logger + Immutable Usage Ledger
CREATE TABLE IF NOT EXISTS public.r14_f01_nutrition_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  barcode VARCHAR(64),
  meal_name VARCHAR(255) NOT NULL,
  calories NUMERIC(10, 2) NOT NULL DEFAULT 0,
  protein_g NUMERIC(10, 2) NOT NULL DEFAULT 0,
  carbs_g NUMERIC(10, 2) NOT NULL DEFAULT 0,
  fat_g NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'logged',
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.r14_f01_nutrition_logs
  DROP CONSTRAINT IF EXISTS r14_f01_nutrition_logs_tenant_idem_uq;
ALTER TABLE public.r14_f01_nutrition_logs
  ADD CONSTRAINT r14_f01_nutrition_logs_tenant_idem_uq UNIQUE (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_r14_f01_nutrition_logs_tenant_created
  ON public.r14_f01_nutrition_logs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.r14_f01_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  resource_id UUID NOT NULL,
  tokens_consumed INTEGER NOT NULL CHECK (tokens_consumed >= 0),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_r14_f01_usage_ledger_tenant
  ON public.r14_f01_usage_ledger (tenant_id, recorded_at DESC);

-- R14-F02: Progressive Overload Workout Planner + Cascading Exercises
CREATE TABLE IF NOT EXISTS public.r14_f02_workout_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plan_name VARCHAR(255) NOT NULL,
  progression_pct NUMERIC(5, 2) NOT NULL DEFAULT 2.5,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.r14_f02_workout_plans
  DROP CONSTRAINT IF EXISTS r14_f02_workout_plans_tenant_idem_uq;
ALTER TABLE public.r14_f02_workout_plans
  ADD CONSTRAINT r14_f02_workout_plans_tenant_idem_uq UNIQUE (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_r14_f02_workout_plans_tenant_created
  ON public.r14_f02_workout_plans (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.r14_f02_plan_exercises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES public.r14_f02_workout_plans(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  exercise_key VARCHAR(128) NOT NULL,
  target_weight_kg NUMERIC(8, 2) NOT NULL DEFAULT 0,
  target_reps INTEGER NOT NULL DEFAULT 8,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_r14_f02_plan_exercises_plan
  ON public.r14_f02_plan_exercises (tenant_id, plan_id);

-- R14-F03: Apple Health / Garmin / Wearable Sync Jobs
CREATE TABLE IF NOT EXISTS public.r14_f03_wearable_sync_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  sync_cursor VARCHAR(255) NOT NULL DEFAULT '',
  records_ingested INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.r14_f03_wearable_sync_jobs
  DROP CONSTRAINT IF EXISTS r14_f03_wearable_sync_jobs_tenant_idem_uq;
ALTER TABLE public.r14_f03_wearable_sync_jobs
  ADD CONSTRAINT r14_f03_wearable_sync_jobs_tenant_idem_uq UNIQUE (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_r14_f03_wearable_sync_tenant_created
  ON public.r14_f03_wearable_sync_jobs (tenant_id, created_at DESC);

-- R14-F04: Biometric Recovery & Sleep Readiness
CREATE TABLE IF NOT EXISTS public.r14_f04_biometric_readiness (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  hrv_ms NUMERIC(8, 2) NOT NULL,
  resting_hr_bpm NUMERIC(6, 2) NOT NULL,
  sleep_hours NUMERIC(5, 2) NOT NULL,
  readiness_score INTEGER NOT NULL CHECK (readiness_score >= 0 AND readiness_score <= 100),
  status VARCHAR(32) NOT NULL DEFAULT 'computed',
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.r14_f04_biometric_readiness
  DROP CONSTRAINT IF EXISTS r14_f04_biometric_readiness_tenant_idem_uq;
ALTER TABLE public.r14_f04_biometric_readiness
  ADD CONSTRAINT r14_f04_biometric_readiness_tenant_idem_uq UNIQUE (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_r14_f04_biometric_readiness_tenant_created
  ON public.r14_f04_biometric_readiness (tenant_id, created_at DESC);

-- R14-F05: Coach-Client Training Portals + Cascading Policies
CREATE TABLE IF NOT EXISTS public.r14_f05_coach_client_portals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  portal_name VARCHAR(255) NOT NULL,
  client_email_hash CHAR(64) NOT NULL,
  encrypted_notes TEXT NOT NULL,
  notes_iv VARCHAR(64) NOT NULL,
  notes_auth_tag VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.r14_f05_coach_client_portals
  DROP CONSTRAINT IF EXISTS r14_f05_coach_client_portals_tenant_idem_uq;
ALTER TABLE public.r14_f05_coach_client_portals
  ADD CONSTRAINT r14_f05_coach_client_portals_tenant_idem_uq UNIQUE (tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_r14_f05_coach_portals_tenant_created
  ON public.r14_f05_coach_client_portals (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.r14_f05_portal_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portal_id UUID NOT NULL REFERENCES public.r14_f05_coach_client_portals(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  scope VARCHAR(64) NOT NULL,
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_r14_f05_portal_policies_portal
  ON public.r14_f05_portal_policies (tenant_id, portal_id);
