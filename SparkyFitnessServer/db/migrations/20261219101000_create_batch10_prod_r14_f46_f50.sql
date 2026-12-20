-- Batch 10 Production Tables (R14-F46..R14-F50, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_grocery_meal_plans_f46 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plan_title VARCHAR(255) NOT NULL,
  weekly_budget_cents INTEGER NOT NULL CHECK (weekly_budget_cents > 0),
  estimated_cost_cents INTEGER NOT NULL CHECK (estimated_cost_cents >= 0),
  target_protein_g INTEGER NOT NULL CHECK (target_protein_g >= 0),
  excluded_allergens_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  plans_per_week_rate NUMERIC(4,2) NOT NULL DEFAULT 2.50 CHECK (plans_per_week_rate >= 0),
  prefs_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'optimized',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f46_grocery_plans_tenant_idem
  ON public.rj_sparky_fitness_grocery_meal_plans_f46 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f46_grocery_plans_tenant_active
  ON public.rj_sparky_fitness_grocery_meal_plans_f46 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_hypertrophy_deload_plans_f47 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  mesocycle_name VARCHAR(255) NOT NULL,
  weekly_sets INTEGER NOT NULL CHECK (weekly_sets >= 1 AND weekly_sets <= 60),
  estimated_1rm_kg NUMERIC(6,2) NOT NULL CHECK (estimated_1rm_kg > 0),
  target_rpe NUMERIC(3,1) NOT NULL CHECK (target_rpe >= 5.0 AND target_rpe <= 10.0),
  injury_risk_flag BOOLEAN NOT NULL DEFAULT FALSE,
  auto_deload_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  pr_progression_pct NUMERIC(5,2) NOT NULL DEFAULT 18.00 CHECK (pr_progression_pct >= 0),
  progression_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'progressing',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f47_hypertrophy_deload_tenant_idem
  ON public.rj_sparky_fitness_hypertrophy_deload_plans_f47 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f47_hypertrophy_deload_tenant_active
  ON public.rj_sparky_fitness_hypertrophy_deload_plans_f47 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_endurance_race_models_f48 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  race_distance VARCHAR(32) NOT NULL DEFAULT 'marathon',
  trimp_score NUMERIC(6,2) NOT NULL CHECK (trimp_score >= 0),
  trimp_source VARCHAR(32) NOT NULL DEFAULT 'gps_pace',
  ctl_score NUMERIC(6,2) NOT NULL CHECK (ctl_score >= 0),
  atl_score NUMERIC(6,2) NOT NULL CHECK (atl_score >= 0),
  tsb_score NUMERIC(6,2) NOT NULL,
  predicted_finish_sec INTEGER NOT NULL CHECK (predicted_finish_sec >= 60),
  prediction_error_pct NUMERIC(4,2) NOT NULL DEFAULT 2.10 CHECK (prediction_error_pct >= 0),
  gps_privacy_zone_radius_m INTEGER NOT NULL DEFAULT 500 CHECK (gps_privacy_zone_radius_m >= 0),
  route_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'calibrated',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f48_endurance_models_tenant_idem
  ON public.rj_sparky_fitness_endurance_race_models_f48 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f48_endurance_models_tenant_active
  ON public.rj_sparky_fitness_endurance_race_models_f48 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_trainer_coach_rosters_f49 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  roster_name VARCHAR(255) NOT NULL,
  active_client_count INTEGER NOT NULL DEFAULT 1 CHECK (active_client_count >= 0),
  client_consent_granted BOOLEAN NOT NULL DEFAULT TRUE,
  invite_token_sha256 CHAR(64) NOT NULL,
  consent_acl_hmac CHAR(64) NOT NULL,
  weekly_checkin_cadence VARCHAR(32) NOT NULL DEFAULT 'weekly',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f49_trainer_rosters_tenant_idem
  ON public.rj_sparky_fitness_trainer_coach_rosters_f49 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f49_trainer_rosters_tenant_active
  ON public.rj_sparky_fitness_trainer_coach_rosters_f49 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_corporate_challenges_f50 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  challenge_name VARCHAR(255) NOT NULL,
  participant_count INTEGER NOT NULL CHECK (participant_count >= 10),
  participation_rate_pct NUMERIC(5,2) NOT NULL CHECK (participation_rate_pct >= 0 AND participation_rate_pct <= 100),
  max_daily_steps_per_user INTEGER NOT NULL DEFAULT 25000 CHECK (max_daily_steps_per_user >= 0),
  anti_cheat_verified BOOLEAN NOT NULL DEFAULT TRUE,
  leaderboard_digest CHAR(64) NOT NULL,
  challenge_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f50_corporate_challenges_tenant_idem
  ON public.rj_sparky_fitness_corporate_challenges_f50 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f50_corporate_challenges_tenant_active
  ON public.rj_sparky_fitness_corporate_challenges_f50 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
