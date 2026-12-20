-- Batch 12 Production Tables (R14-F56..R14-F60, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_cgm_biomarker_overlays_f56 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  sensor_source VARCHAR(64) NOT NULL,
  avg_glucose_mg_dl NUMERIC(5,1) NOT NULL CHECK (avg_glucose_mg_dl > 0),
  time_in_range_pct NUMERIC(5,2) NOT NULL CHECK (time_in_range_pct >= 0 AND time_in_range_pct <= 100),
  lab_upload_conv_pct NUMERIC(5,2) NOT NULL DEFAULT 48.00 CHECK (lab_upload_conv_pct >= 0 AND lab_upload_conv_pct <= 100),
  e2ee_cipher_algo VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  wellness_disclaimer VARCHAR(128) NOT NULL DEFAULT 'non_medical_wellness_only',
  biomarker_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'correlated',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f56_cgm_overlay_tenant_idem
  ON public.rj_sparky_fitness_cgm_biomarker_overlays_f56 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f56_cgm_overlay_tenant_active
  ON public.rj_sparky_fitness_cgm_biomarker_overlays_f56 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_voice_gym_sessions_f57 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  locale_code VARCHAR(32) NOT NULL DEFAULT 'en-US',
  exercise_name VARCHAR(255) NOT NULL,
  logged_reps INTEGER NOT NULL CHECK (logged_reps >= 1),
  logged_weight_kg NUMERIC(6,2) NOT NULL CHECK (logged_weight_kg >= 0),
  voice_log_latency_ms INTEGER NOT NULL CHECK (voice_log_latency_ms >= 0),
  vad_noise_gate_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ephemeral_audio_purged BOOLEAN NOT NULL DEFAULT TRUE,
  audio_session_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'logged',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f57_voice_gym_tenant_idem
  ON public.rj_sparky_fitness_voice_gym_sessions_f57 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f57_voice_gym_tenant_active
  ON public.rj_sparky_fitness_voice_gym_sessions_f57 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_barbell_form_sessions_f58 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  lift_type VARCHAR(64) NOT NULL,
  mean_bar_velocity_mps NUMERIC(4,2) NOT NULL CHECK (mean_bar_velocity_mps >= 0),
  bar_path_deviation_mm NUMERIC(5,1) NOT NULL CHECK (bar_path_deviation_mm >= 0),
  tracking_fps INTEGER NOT NULL CHECK (tracking_fps >= 1),
  framing_confidence_pct NUMERIC(5,2) NOT NULL CHECK (framing_confidence_pct >= 0 AND framing_confidence_pct <= 100),
  on_device_only BOOLEAN NOT NULL DEFAULT TRUE,
  kinematics_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'analyzed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f58_barbell_form_tenant_idem
  ON public.rj_sparky_fitness_barbell_form_sessions_f58 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f58_barbell_form_tenant_active
  ON public.rj_sparky_fitness_barbell_form_sessions_f58 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_cbt_habit_loops_f59 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  habit_cue_label VARCHAR(255) NOT NULL,
  tone_variant VARCHAR(32) NOT NULL DEFAULT 'empathetic_coach',
  journal_e2ee_encrypted BOOLEAN NOT NULL DEFAULT TRUE,
  weekend_binge_reduction_pct NUMERIC(5,2) NOT NULL DEFAULT 32.00 CHECK (weekend_binge_reduction_pct >= 0 AND weekend_binge_reduction_pct <= 100),
  habit_graph_digest CHAR(64) NOT NULL,
  nudge_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f59_cbt_habits_tenant_idem
  ON public.rj_sparky_fitness_cbt_habit_loops_f59 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f59_cbt_habits_tenant_active
  ON public.rj_sparky_fitness_cbt_habit_loops_f59 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_family_pod_plans_f60 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  pod_name VARCHAR(255) NOT NULL,
  member_count INTEGER NOT NULL CHECK (member_count >= 1 AND member_count <= 4),
  avg_members_per_pod NUMERIC(4,2) NOT NULL DEFAULT 3.00 CHECK (avg_members_per_pod >= 1),
  hide_weight_default BOOLEAN NOT NULL DEFAULT TRUE,
  per_metric_acl_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  pod_acl_digest CHAR(64) NOT NULL,
  pod_acl_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f60_family_pods_tenant_idem
  ON public.rj_sparky_fitness_family_pod_plans_f60 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f60_family_pods_tenant_active
  ON public.rj_sparky_fitness_family_pod_plans_f60 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
