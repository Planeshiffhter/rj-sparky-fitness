-- Batch 13 Production Tables (R14-F61..R14-F65, Issue #2)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_client_progress_packs_f61 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  client_label VARCHAR(255) NOT NULL,
  template_id VARCHAR(64) NOT NULL DEFAULT 'r01_deterministic_v1',
  coach_weekly_use_pct NUMERIC(5,2) NOT NULL DEFAULT 92.00 CHECK (coach_weekly_use_pct >= 0 AND coach_weekly_use_pct <= 100),
  white_label_brand VARCHAR(128) NOT NULL DEFAULT 'default_pt',
  r38_narrative_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  coach_token_scoped BOOLEAN NOT NULL DEFAULT TRUE,
  pdf_pack_digest CHAR(64) NOT NULL,
  pack_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'rendered',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f61_progress_pack_tenant_idem
  ON public.rj_sparky_fitness_client_progress_packs_f61 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f61_progress_pack_tenant_active
  ON public.rj_sparky_fitness_client_progress_packs_f61 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_hris_sso_provisioning_f62 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  hris_provider VARCHAR(32) NOT NULL,
  protocol_mode VARCHAR(32) NOT NULL,
  synced_member_count INTEGER NOT NULL CHECK (synced_member_count >= 0),
  onboarding_minutes NUMERIC(6,2) NOT NULL CHECK (onboarding_minutes >= 0),
  pii_minimized BOOLEAN NOT NULL DEFAULT TRUE,
  connector_retry_count INTEGER NOT NULL DEFAULT 0 CHECK (connector_retry_count >= 0),
  sync_digest CHAR(64) NOT NULL,
  webhook_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f62_hris_sso_tenant_idem
  ON public.rj_sparky_fitness_hris_sso_provisioning_f62 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f62_hris_sso_tenant_active
  ON public.rj_sparky_fitness_hris_sso_provisioning_f62 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_wellness_stipend_ledger_f63 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  reward_channel VARCHAR(32) NOT NULL,
  points_redeemed INTEGER NOT NULL CHECK (points_redeemed >= 1),
  gmv_cents INTEGER NOT NULL CHECK (gmv_cents >= 0),
  platform_fee_cents INTEGER NOT NULL CHECK (platform_fee_cents >= 0),
  reward_redemption_pct NUMERIC(5,2) NOT NULL DEFAULT 72.00 CHECK (reward_redemption_pct >= 0 AND reward_redemption_pct <= 100),
  wearable_verified BOOLEAN NOT NULL DEFAULT TRUE,
  fraud_check_passed BOOLEAN NOT NULL DEFAULT TRUE,
  ledger_digest CHAR(64) NOT NULL,
  webhook_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'redeemed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f63_stipend_tenant_idem
  ON public.rj_sparky_fitness_wellness_stipend_ledger_f63 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f63_stipend_tenant_active
  ON public.rj_sparky_fitness_wellness_stipend_ledger_f63 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_pt_webrtc_sessions_f64 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  room_code VARCHAR(128) NOT NULL,
  media_mode VARCHAR(32) NOT NULL DEFAULT 'video_hd',
  bandwidth_kbps INTEGER NOT NULL CHECK (bandwidth_kbps >= 0),
  coach_adoption_pct NUMERIC(5,2) NOT NULL DEFAULT 42.00 CHECK (coach_adoption_pct >= 0 AND coach_adoption_pct <= 100),
  e2ee_consent_granted BOOLEAN NOT NULL DEFAULT TRUE,
  r38_notes_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  session_digest CHAR(64) NOT NULL,
  room_token_hmac CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f64_pt_webrtc_tenant_idem
  ON public.rj_sparky_fitness_pt_webrtc_sessions_f64 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f64_pt_webrtc_tenant_active
  ON public.rj_sparky_fitness_pt_webrtc_sessions_f64 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_circadian_sleep_plans_f65 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  schedule_mode VARCHAR(32) NOT NULL,
  timezone_shift_hours NUMERIC(4,1) NOT NULL DEFAULT 0,
  avg_sleep_gain_minutes NUMERIC(6,2) NOT NULL DEFAULT 26.00 CHECK (avg_sleep_gain_minutes >= 0),
  light_exposure_window VARCHAR(128) NOT NULL,
  local_telemetry_only BOOLEAN NOT NULL DEFAULT TRUE,
  trend_over_absolute BOOLEAN NOT NULL DEFAULT TRUE,
  plan_digest CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'optimized',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f65_circadian_tenant_idem
  ON public.rj_sparky_fitness_circadian_sleep_plans_f65 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f65_circadian_tenant_active
  ON public.rj_sparky_fitness_circadian_sleep_plans_f65 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;
