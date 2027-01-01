-- R14 foundation. Keep DDL, data upgrades and default-deny policies in the
-- migration runner's transaction. Prior staging snapshots recorded individual
-- batch filenames. Their IF NOT EXISTS definitions are safe to replay here.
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

-- Batch 2 Production Tables (R14-F06..R14-F10)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.r14_f06_habit_streaks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  habit_name VARCHAR(200) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'general',
  current_streak INTEGER NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak INTEGER NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  coaching_prompt TEXT NOT NULL DEFAULT '',
  rrf_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f06_habit_streaks_tenant_idem
  ON public.r14_f06_habit_streaks (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f06_habit_streaks_tenant_active
  ON public.r14_f06_habit_streaks (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f07_offline_workout_sync (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_id VARCHAR(128) NOT NULL,
  workout_title VARCHAR(200) NOT NULL,
  offline_recorded_at TIMESTAMPTZ NOT NULL,
  sync_status VARCHAR(32) NOT NULL DEFAULT 'queued',
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f07_offline_sync_tenant_idem
  ON public.r14_f07_offline_workout_sync (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f07_offline_sync_tenant_active
  ON public.r14_f07_offline_workout_sync (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f08_zk_health_vault (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  vault_label VARCHAR(200) NOT NULL,
  capability_scope VARCHAR(64) NOT NULL DEFAULT 'self:read_write',
  key_version INTEGER NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 VARCHAR(64) NOT NULL,
  auth_tag_b64 VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'sealed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f08_zk_vault_tenant_idem
  ON public.r14_f08_zk_health_vault (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f08_zk_vault_tenant_active
  ON public.r14_f08_zk_health_vault (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f09_rebac_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  object_type VARCHAR(64) NOT NULL,
  object_id VARCHAR(128) NOT NULL,
  relation VARCHAR(64) NOT NULL,
  subject_id VARCHAR(128) NOT NULL,
  effect VARCHAR(16) NOT NULL DEFAULT 'allow',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f09_rebac_tenant_idem
  ON public.r14_f09_rebac_policies (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f09_rebac_tuple_lookup
  ON public.r14_f09_rebac_policies (tenant_id, object_type, object_id, relation, subject_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f10_ai_routing_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  task_type VARCHAR(64) NOT NULL,
  selected_model VARCHAR(128) NOT NULL,
  dlp_redactions_count INTEGER NOT NULL DEFAULT 0 CHECK (dlp_redactions_count >= 0),
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_microusd >= 0),
  latency_budget_ms INTEGER NOT NULL DEFAULT 500 CHECK (latency_budget_ms > 0),
  status VARCHAR(32) NOT NULL DEFAULT 'routed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f10_ai_routing_tenant_idem
  ON public.r14_f10_ai_routing_traces (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f10_ai_routing_tenant_active
  ON public.r14_f10_ai_routing_traces (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Batch 3 Production Tables (R14-F11..R14-F15)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.r14_f11_telemetry_slo_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  service_name VARCHAR(128) NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  p95_latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p95_latency_ms >= 0),
  sampled_rate DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (sampled_rate >= 0 AND sampled_rate <= 1.0),
  anomaly_detected BOOLEAN NOT NULL DEFAULT false,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f11_telemetry_tenant_idem
  ON public.r14_f11_telemetry_slo_windows (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f11_telemetry_tenant_active
  ON public.r14_f11_telemetry_slo_windows (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f12_mcp_tool_invocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  tool_name VARCHAR(128) NOT NULL,
  schema_version VARCHAR(32) NOT NULL DEFAULT 'own20.mcp.v1',
  approval_status VARCHAR(32) NOT NULL DEFAULT 'pending_approval',
  capability_scope VARCHAR(64) NOT NULL DEFAULT 'mcp:invoke',
  latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f12_mcp_tenant_idem
  ON public.r14_f12_mcp_tool_invocations (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f12_mcp_tenant_active
  ON public.r14_f12_mcp_tool_invocations (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f13_cloudevents_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  event_type VARCHAR(160) NOT NULL,
  event_source VARCHAR(200) NOT NULL,
  dispatch_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f13_outbox_tenant_idem
  ON public.r14_f13_cloudevents_outbox (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f13_outbox_tenant_active
  ON public.r14_f13_cloudevents_outbox (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f14_search_sync_checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  index_name VARCHAR(128) NOT NULL,
  cursor_token VARCHAR(255) NOT NULL DEFAULT '',
  bm25_weight DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (bm25_weight >= 0 AND bm25_weight <= 1),
  vector_weight DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (vector_weight >= 0 AND vector_weight <= 1),
  indexed_docs_count INTEGER NOT NULL DEFAULT 0 CHECK (indexed_docs_count >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f14_search_tenant_idem
  ON public.r14_f14_search_sync_checkpoints (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f14_search_tenant_active
  ON public.r14_f14_search_sync_checkpoints (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f15_ci_quality_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  suite_name VARCHAR(128) NOT NULL,
  git_commit_sha VARCHAR(64) NOT NULL,
  tests_total INTEGER NOT NULL DEFAULT 0 CHECK (tests_total >= 0),
  tests_passed INTEGER NOT NULL DEFAULT 0 CHECK (tests_passed >= 0),
  tests_failed INTEGER NOT NULL DEFAULT 0 CHECK (tests_failed >= 0),
  runtime_ms INTEGER NOT NULL DEFAULT 0 CHECK (runtime_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'passed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f15_ci_tenant_idem
  ON public.r14_f15_ci_quality_snapshots (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f15_ci_tenant_active
  ON public.r14_f15_ci_quality_snapshots (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Batch 4 Production Tables (R14-F16..R14-F20)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.r14_f16_api_key_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  sdk_target VARCHAR(64) NOT NULL DEFAULT 'typescript-v1',
  grant_name VARCHAR(160) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  scopes JSONB NOT NULL DEFAULT '["read"]'::jsonb,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f16_api_key_grants_tenant_idem
  ON public.r14_f16_api_key_grants (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f16_api_key_grants_tenant_active
  ON public.r14_f16_api_key_grants (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f17_storage_partition_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  table_name VARCHAR(128) NOT NULL,
  partition_key VARCHAR(128) NOT NULL,
  retention_days INTEGER NOT NULL DEFAULT 365 CHECK (retention_days > 0),
  backup_uri VARCHAR(255) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f17_storage_partition_tenant_idem
  ON public.r14_f17_storage_partition_catalog (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f17_storage_partition_tenant_active
  ON public.r14_f17_storage_partition_catalog (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f18_security_audit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  vault_resource_id VARCHAR(128) NOT NULL,
  action_type VARCHAR(64) NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 VARCHAR(64) NOT NULL,
  auth_tag_b64 VARCHAR(64) NOT NULL,
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'sealed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f18_audit_ledger_tenant_idem
  ON public.r14_f18_security_audit_ledger (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f18_audit_ledger_tenant_active
  ON public.r14_f18_security_audit_ledger (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f19_onboarding_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  source_platform VARCHAR(64) NOT NULL DEFAULT 'myfitnesspal',
  template_slug VARCHAR(128) NOT NULL,
  current_step VARCHAR(64) NOT NULL DEFAULT 'upload',
  imported_records INTEGER NOT NULL DEFAULT 0 CHECK (imported_records >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'in_progress',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f19_onboarding_tenant_idem
  ON public.r14_f19_onboarding_progress (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f19_onboarding_tenant_active
  ON public.r14_f19_onboarding_progress (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.r14_f20_billing_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plan_tier VARCHAR(64) NOT NULL DEFAULT 'pro',
  metric_name VARCHAR(64) NOT NULL,
  quota_limit INTEGER NOT NULL DEFAULT 1000 CHECK (quota_limit >= 0),
  usage_consumed INTEGER NOT NULL DEFAULT 0 CHECK (usage_consumed >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f20_billing_tenant_idem
  ON public.r14_f20_billing_entitlements (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f20_billing_tenant_active
  ON public.r14_f20_billing_entitlements (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Batch 5 Production Tables (R14-F21..R14-F25)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_perf_benchmark_runs_f21 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  route_key VARCHAR(160) NOT NULL,
  singleflight_key VARCHAR(160) NOT NULL,
  baseline_p95_ms INTEGER NOT NULL CHECK (baseline_p95_ms > 0),
  observed_p95_ms INTEGER NOT NULL CHECK (observed_p95_ms >= 0),
  cache_ttl_sec INTEGER NOT NULL DEFAULT 60 CHECK (cache_ttl_sec >= 0),
  cache_etag CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'optimal',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f21_perf_runs_tenant_idem
  ON public.rj_sparky_fitness_perf_benchmark_runs_f21 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f21_perf_runs_tenant_active
  ON public.rj_sparky_fitness_perf_benchmark_runs_f21 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_collab_crdt_snapshots_f22 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  document_key VARCHAR(160) NOT NULL,
  state_vector_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  delta_payload_b64 TEXT NOT NULL,
  delta_hmac CHAR(64) NOT NULL,
  active_editors_count INTEGER NOT NULL DEFAULT 1 CHECK (active_editors_count >= 0),
  propagation_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (propagation_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f22_crdt_snapshots_tenant_idem
  ON public.rj_sparky_fitness_collab_crdt_snapshots_f22 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f22_crdt_snapshots_tenant_active
  ON public.rj_sparky_fitness_collab_crdt_snapshots_f22 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_report_schedules_f23 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  dashboard_slug VARCHAR(160) NOT NULL,
  cron_expression VARCHAR(64) NOT NULL DEFAULT '0 8 * * 1',
  embed_token_jti VARCHAR(128) NOT NULL,
  embed_token_hash CHAR(64) NOT NULL,
  render_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (render_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f23_report_schedules_tenant_idem
  ON public.rj_sparky_fitness_report_schedules_f23 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f23_report_schedules_tenant_active
  ON public.rj_sparky_fitness_report_schedules_f23 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_document_export_jobs_f24 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  template_id VARCHAR(128) NOT NULL,
  pdfa_profile VARCHAR(32) NOT NULL DEFAULT 'PDF/A-2b',
  artifact_sha256 CHAR(64) NOT NULL,
  render_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (render_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f24_export_jobs_tenant_idem
  ON public.rj_sparky_fitness_document_export_jobs_f24 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f24_export_jobs_tenant_active
  ON public.rj_sparky_fitness_document_export_jobs_f24 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_experiment_assignments_f25 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  flag_key VARCHAR(128) NOT NULL,
  subject_key VARCHAR(160) NOT NULL,
  rollout_percentage INTEGER NOT NULL DEFAULT 0 CHECK (rollout_percentage >= 0 AND rollout_percentage <= 100),
  bucket_value INTEGER NOT NULL CHECK (bucket_value >= 0 AND bucket_value < 10000),
  assigned_variant VARCHAR(64) NOT NULL DEFAULT 'control',
  eval_latency_us INTEGER NOT NULL DEFAULT 0 CHECK (eval_latency_us >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f25_experiments_tenant_idem
  ON public.rj_sparky_fitness_experiment_assignments_f25 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f25_experiments_tenant_active
  ON public.rj_sparky_fitness_experiment_assignments_f25 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Batch 6 Production Tables (R14-F26..R14-F30)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_comms_delivery_log_f26 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  direction VARCHAR(16) NOT NULL DEFAULT 'outbound',
  recipient_hash CHAR(64) NOT NULL,
  mta_sts_policy VARCHAR(32) NOT NULL DEFAULT 'enforce',
  dkim_signature_hmac CHAR(64) NOT NULL,
  enqueue_latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (enqueue_latency_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'enqueued',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f26_comms_delivery_tenant_idem
  ON public.rj_sparky_fitness_comms_delivery_log_f26 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f26_comms_delivery_tenant_active
  ON public.rj_sparky_fitness_comms_delivery_log_f26 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_enterprise_scim_sync_f27 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  idp_protocol VARCHAR(16) NOT NULL DEFAULT 'oidc',
  scim_group_external_id VARCHAR(160) NOT NULL,
  rebac_tuples_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  propagation_ms INTEGER NOT NULL DEFAULT 0 CHECK (propagation_ms >= 0),
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f27_scim_sync_tenant_idem
  ON public.rj_sparky_fitness_enterprise_scim_sync_f27 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f27_scim_sync_tenant_active
  ON public.rj_sparky_fitness_enterprise_scim_sync_f27 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_graph_sync_entities_f28 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  entity_key VARCHAR(160) NOT NULL,
  entity_type VARCHAR(64) NOT NULL DEFAULT 'concept',
  edges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  graph_digest CHAR(64) NOT NULL,
  query_p95_ms INTEGER NOT NULL DEFAULT 0 CHECK (query_p95_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'indexed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f28_graph_entities_tenant_idem
  ON public.rj_sparky_fitness_graph_sync_entities_f28 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f28_graph_entities_tenant_active
  ON public.rj_sparky_fitness_graph_sync_entities_f28 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_audio_media_sessions_f29 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  locale_code VARCHAR(32) NOT NULL DEFAULT 'en-US',
  codec VARCHAR(16) NOT NULL DEFAULT 'opus',
  vad_confidence INTEGER NOT NULL DEFAULT 95 CHECK (vad_confidence >= 0 AND vad_confidence <= 100),
  ttfa_ms INTEGER NOT NULL DEFAULT 0 CHECK (ttfa_ms >= 0),
  audio_manifest_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'streaming',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f29_audio_sessions_tenant_idem
  ON public.rj_sparky_fitness_audio_media_sessions_f29 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f29_audio_sessions_tenant_active
  ON public.rj_sparky_fitness_audio_media_sessions_f29 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_ocr_extraction_jobs_f30 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  ocr_engine VARCHAR(32) NOT NULL DEFAULT 'tesseract',
  source_sha256 CHAR(64) NOT NULL,
  confidence_score INTEGER NOT NULL DEFAULT 92 CHECK (confidence_score >= 0 AND confidence_score <= 100),
  page_count INTEGER NOT NULL DEFAULT 1 CHECK (page_count >= 1),
  ms_per_page INTEGER NOT NULL DEFAULT 0 CHECK (ms_per_page >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'completed',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f30_ocr_jobs_tenant_idem
  ON public.rj_sparky_fitness_ocr_extraction_jobs_f30 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f30_ocr_jobs_tenant_active
  ON public.rj_sparky_fitness_ocr_extraction_jobs_f30 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Batch 7 Production Tables (R14-F31..R14-F35)
-- Normalized, tenant-scoped, idempotent DDL with composite indexes and ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_deployment_release_meta_f31 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  release_tag VARCHAR(64) NOT NULL,
  helm_chart_version VARCHAR(64) NOT NULL DEFAULT '1.0.0',
  bundle_sha256 CHAR(64) NOT NULL,
  cold_boot_sec INTEGER NOT NULL DEFAULT 45 CHECK (cold_boot_sec >= 0),
  airgapped_verified BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(32) NOT NULL DEFAULT 'reconciled',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f31_deploy_meta_tenant_idem
  ON public.rj_sparky_fitness_deployment_release_meta_f31 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f31_deploy_meta_tenant_active
  ON public.rj_sparky_fitness_deployment_release_meta_f31 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_installed_extensions_f32 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plugin_slug VARCHAR(128) NOT NULL,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  manifest_hmac CHAR(64) NOT NULL,
  cold_start_ms INTEGER NOT NULL DEFAULT 10 CHECK (cold_start_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f32_extensions_tenant_idem
  ON public.rj_sparky_fitness_installed_extensions_f32 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f32_extensions_tenant_active
  ON public.rj_sparky_fitness_installed_extensions_f32 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_i18n_override_bundles_f33 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  locale_code VARCHAR(32) NOT NULL,
  direction VARCHAR(8) NOT NULL DEFAULT 'ltr',
  region_compliance_profile VARCHAR(64) NOT NULL DEFAULT 'gdpr',
  bundle_gzip_bytes INTEGER NOT NULL DEFAULT 4096 CHECK (bundle_gzip_bytes >= 0),
  bundle_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'published',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f33_i18n_bundles_tenant_idem
  ON public.rj_sparky_fitness_i18n_override_bundles_f33 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f33_i18n_bundles_tenant_active
  ON public.rj_sparky_fitness_i18n_override_bundles_f33 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_mobile_sync_cursors_f34 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  device_key VARCHAR(128) NOT NULL,
  cursor_token VARCHAR(160) NOT NULL,
  pending_mutations INTEGER NOT NULL DEFAULT 0 CHECK (pending_mutations >= 0),
  lighthouse_pwa_score INTEGER NOT NULL DEFAULT 98 CHECK (lighthouse_pwa_score >= 0 AND lighthouse_pwa_score <= 100),
  push_endpoint_sha256 CHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f34_mobile_cursors_tenant_idem
  ON public.rj_sparky_fitness_mobile_sync_cursors_f34 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f34_mobile_cursors_tenant_active
  ON public.rj_sparky_fitness_mobile_sync_cursors_f34 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rj_sparky_fitness_autonomous_agent_runs_f35 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(255) NOT NULL,
  plan_key VARCHAR(160) NOT NULL,
  max_steps INTEGER NOT NULL DEFAULT 10 CHECK (max_steps >= 1 AND max_steps <= 25),
  steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  plan_digest CHAR(64) NOT NULL,
  spinup_ms INTEGER NOT NULL DEFAULT 400 CHECK (spinup_ms >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'ready',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum CHAR(64) NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_r14_f35_agent_runs_tenant_idem
  ON public.rj_sparky_fitness_autonomous_agent_runs_f35 (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_r14_f35_agent_runs_tenant_active
  ON public.rj_sparky_fitness_autonomous_agent_runs_f35 (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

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

-- Reconcile the original staging contracts with the feature repositories.
ALTER TABLE public.r14_f02_workout_plans
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f02_workout_plans SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f02_workout_plans
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f03_wearable_sync_jobs
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f03_wearable_sync_jobs SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f03_wearable_sync_jobs
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f04_biometric_readiness
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f04_biometric_readiness SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f04_biometric_readiness
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f05_coach_client_portals
  ADD COLUMN IF NOT EXISTS coach_actor_id UUID;
UPDATE public.r14_f05_coach_client_portals SET coach_actor_id = tenant_id WHERE coach_actor_id IS NULL;
ALTER TABLE public.r14_f05_coach_client_portals
  ALTER COLUMN coach_actor_id SET NOT NULL;
ALTER TABLE public.r14_f07_offline_workout_sync
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f07_offline_workout_sync SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f07_offline_workout_sync
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f08_zk_health_vault
  ADD COLUMN IF NOT EXISTS owner_actor_id UUID;
UPDATE public.r14_f08_zk_health_vault SET owner_actor_id = tenant_id WHERE owner_actor_id IS NULL;
ALTER TABLE public.r14_f08_zk_health_vault
  ALTER COLUMN owner_actor_id SET NOT NULL;
ALTER TABLE public.r14_f09_rebac_policies
  ADD COLUMN IF NOT EXISTS created_by UUID;
UPDATE public.r14_f09_rebac_policies SET created_by = tenant_id WHERE created_by IS NULL;
ALTER TABLE public.r14_f09_rebac_policies
  ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE public.r14_f12_mcp_tool_invocations
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f12_mcp_tool_invocations SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f12_mcp_tool_invocations
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f18_security_audit_ledger
  ADD COLUMN IF NOT EXISTS actor_id UUID;
UPDATE public.r14_f18_security_audit_ledger SET actor_id = tenant_id WHERE actor_id IS NULL;
ALTER TABLE public.r14_f18_security_audit_ledger
  ALTER COLUMN actor_id SET NOT NULL;
ALTER TABLE public.r14_f02_workout_plans
  ADD COLUMN IF NOT EXISTS dependencies JSONB NOT NULL DEFAULT '[]';
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f02_plan_exercises'::regclass AND attname = 'target_weight_kg' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f02_plan_exercises RENAME COLUMN target_weight_kg TO base_weight_kg;
  END IF;
END $rename$;
ALTER TABLE public.r14_f02_plan_exercises
  ADD COLUMN IF NOT EXISTS exercise_name TEXT,
  ADD COLUMN IF NOT EXISTS target_sets INTEGER CHECK (target_sets > 0),
  ADD COLUMN IF NOT EXISTS progression_step_kg NUMERIC(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.r14_f03_wearable_sync_jobs
  ADD COLUMN IF NOT EXISTS webhook_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.r14_f04_biometric_readiness
  ADD COLUMN IF NOT EXISTS latency_ms INTEGER CHECK (latency_ms >= 0),
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS readiness_band TEXT;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f05_coach_client_portals'::regclass AND attname = 'encrypted_notes' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f05_coach_client_portals RENAME COLUMN encrypted_notes TO coach_notes_ciphertext;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f05_coach_client_portals'::regclass AND attname = 'notes_iv' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f05_coach_client_portals RENAME COLUMN notes_iv TO coach_notes_iv;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f05_coach_client_portals'::regclass AND attname = 'notes_auth_tag' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f05_coach_client_portals RENAME COLUMN notes_auth_tag TO coach_notes_auth_tag;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f05_coach_client_portals'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f05_coach_client_portals RENAME COLUMN audit_checksum TO grant_signature;
  END IF;
END $rename$;
ALTER TABLE public.r14_f05_coach_client_portals
  ADD COLUMN IF NOT EXISTS scopes JSONB NOT NULL DEFAULT '[]';
ALTER TABLE public.r14_f05_portal_policies
  ADD COLUMN IF NOT EXISTS effect TEXT CHECK (effect IN ('allow','deny'));
UPDATE public.r14_f05_portal_policies SET effect = CASE WHEN granted THEN 'allow' ELSE 'deny' END WHERE effect IS NULL;
ALTER TABLE public.r14_f05_portal_policies
  ALTER COLUMN effect SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS r14_f02_tenant_row ON public.r14_f02_workout_plans (tenant_id, id);
ALTER TABLE public.r14_f02_plan_exercises
  DROP CONSTRAINT IF EXISTS r14_f02_tenant_parent,
  ADD CONSTRAINT r14_f02_tenant_parent FOREIGN KEY (tenant_id, plan_id) REFERENCES public.r14_f02_workout_plans (tenant_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS r14_f05_tenant_row ON public.r14_f05_coach_client_portals (tenant_id, id);
ALTER TABLE public.r14_f05_portal_policies
  DROP CONSTRAINT IF EXISTS r14_f05_tenant_parent,
  ADD CONSTRAINT r14_f05_tenant_parent FOREIGN KEY (tenant_id, portal_id) REFERENCES public.r14_f05_coach_client_portals (tenant_id, id) ON DELETE CASCADE;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f07_offline_workout_sync'::regclass AND attname = 'workout_title' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f07_offline_workout_sync RENAME COLUMN workout_title TO workout_name;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f07_offline_workout_sync'::regclass AND attname = 'offline_recorded_at' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f07_offline_workout_sync RENAME COLUMN offline_recorded_at TO recorded_at;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f07_offline_workout_sync'::regclass AND attname = 'payload_json' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f07_offline_workout_sync RENAME COLUMN payload_json TO offline_payload;
  END IF;
END $rename$;
ALTER TABLE public.r14_f07_offline_workout_sync
  ADD COLUMN IF NOT EXISTS client_sequence BIGINT,
  ADD COLUMN IF NOT EXISTS conflict_resolution TEXT,
  ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f08_zk_health_vault'::regclass AND attname = 'vault_label' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f08_zk_health_vault RENAME COLUMN vault_label TO record_label;
  END IF;
END $rename$;
ALTER TABLE public.r14_f08_zk_health_vault
  ADD COLUMN IF NOT EXISTS record_category TEXT NOT NULL DEFAULT 'other' CHECK (record_category IN ('labs','genomics','medications','clinical_notes','biometrics','other'));
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f09_rebac_policies'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f09_rebac_policies RENAME COLUMN audit_checksum TO payload_hash;
  END IF;
END $rename$;
ALTER TABLE public.r14_f09_rebac_policies
  ADD COLUMN IF NOT EXISTS subject_type TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS caveat JSONB NOT NULL DEFAULT '{}';
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f10_ai_routing_traces'::regclass AND attname = 'dlp_redactions_count' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f10_ai_routing_traces RENAME COLUMN dlp_redactions_count TO pii_redaction_count;
  END IF;
END $rename$;
ALTER TABLE public.r14_f10_ai_routing_traces
  ADD COLUMN IF NOT EXISTS degraded_fallback BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_cost_microusd BIGINT,
  ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS pii_categories JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS sanitized_prompt TEXT;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f12_mcp_tool_invocations'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f12_mcp_tool_invocations RENAME COLUMN audit_checksum TO request_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f13_cloudevents_outbox'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f13_cloudevents_outbox RENAME COLUMN audit_checksum TO payload_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f14_search_sync_checkpoints'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f14_search_sync_checkpoints RENAME COLUMN audit_checksum TO payload_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f15_ci_quality_snapshots'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f15_ci_quality_snapshots RENAME COLUMN audit_checksum TO request_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f17_storage_partition_catalog'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f17_storage_partition_catalog RENAME COLUMN audit_checksum TO payload_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f19_onboarding_progress'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f19_onboarding_progress RENAME COLUMN audit_checksum TO request_hash;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f20_billing_entitlements'::regclass AND attname = 'audit_checksum' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f20_billing_entitlements RENAME COLUMN audit_checksum TO request_hash;
  END IF;
END $rename$;
ALTER TABLE public.r14_f12_mcp_tool_invocations
  ADD COLUMN IF NOT EXISTS approval_reason TEXT,
  ADD COLUMN IF NOT EXISTS approved_by UUID,
  ADD COLUMN IF NOT EXISTS cloud_event_id TEXT,
  ADD COLUMN IF NOT EXISTS execution_status TEXT,
  ADD COLUMN IF NOT EXISTS input_payload JSONB,
  ADD COLUMN IF NOT EXISTS output_payload JSONB,
  ADD COLUMN IF NOT EXISTS requires_human_approval BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS schema_hash TEXT,
  ADD COLUMN IF NOT EXISTS tool_version TEXT;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f13_cloudevents_outbox'::regclass AND attname = 'retry_count' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f13_cloudevents_outbox RENAME COLUMN retry_count TO attempt_count;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f13_cloudevents_outbox'::regclass AND attname = 'payload_json' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f13_cloudevents_outbox RENAME COLUMN payload_json TO cloudevent_envelope;
  END IF;
END $rename$;
ALTER TABLE public.r14_f13_cloudevents_outbox
  ADD COLUMN IF NOT EXISTS event_subject TEXT,
  ADD COLUMN IF NOT EXISTS workflow_target TEXT,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS r14_outbox_pending ON public.r14_f13_cloudevents_outbox (tenant_id, created_at, id) WHERE deleted_at IS NULL AND dispatch_status IN ('pending','failed');
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f14_search_sync_checkpoints'::regclass AND attname = 'indexed_docs_count' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f14_search_sync_checkpoints RENAME COLUMN indexed_docs_count TO documents_indexed;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f14_search_sync_checkpoints'::regclass AND attname = 'cursor_token' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f14_search_sync_checkpoints RENAME COLUMN cursor_token TO last_synced_cursor;
  END IF;
END $rename$;
ALTER TABLE public.r14_f14_search_sync_checkpoints
  ADD COLUMN IF NOT EXISTS collection_namespace TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS vector_dimensions INTEGER;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f15_ci_quality_snapshots'::regclass AND attname = 'git_commit_sha' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f15_ci_quality_snapshots RENAME COLUMN git_commit_sha TO commit_sha;
  END IF;
END $rename$;
ALTER TABLE public.r14_f15_ci_quality_snapshots
  ADD COLUMN IF NOT EXISTS branch TEXT,
  ADD COLUMN IF NOT EXISTS contract_violations INTEGER,
  ADD COLUMN IF NOT EXISTS coverage_pct DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS environment TEXT,
  ADD COLUMN IF NOT EXISTS error_rate_pct DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS metrics JSONB,
  ADD COLUMN IF NOT EXISTS p95_latency_ms DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS regression_count INTEGER,
  ADD COLUMN IF NOT EXISTS tests_skipped INTEGER;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f17_storage_partition_catalog'::regclass AND attname = 'table_name' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f17_storage_partition_catalog RENAME COLUMN table_name TO table_or_bucket;
  END IF;
END $rename$;
ALTER TABLE public.r14_f17_storage_partition_catalog
  ADD COLUMN IF NOT EXISTS backup_policy JSONB,
  ADD COLUMN IF NOT EXISTS backup_status TEXT,
  ADD COLUMN IF NOT EXISTS range_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS range_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS storage_backend TEXT,
  ADD COLUMN IF NOT EXISTS tenant_hash_bucket INTEGER,
  ADD COLUMN IF NOT EXISTS last_backup_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_backup_checksum TEXT;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f18_security_audit_ledger'::regclass AND attname = 'action_type' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f18_security_audit_ledger RENAME COLUMN action_type TO action;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f18_security_audit_ledger'::regclass AND attname = 'vault_resource_id' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f18_security_audit_ledger RENAME COLUMN vault_resource_id TO vault_scope;
  END IF;
END $rename$;
ALTER TABLE public.r14_f18_security_audit_ledger
  ALTER COLUMN audit_checksum DROP NOT NULL;
ALTER TABLE public.r14_f18_security_audit_ledger
  ADD COLUMN IF NOT EXISTS key_version INTEGER,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}';
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f19_onboarding_progress'::regclass AND attname = 'template_slug' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f19_onboarding_progress RENAME COLUMN template_slug TO template_id;
  END IF;
END $rename$;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f19_onboarding_progress'::regclass AND attname = 'imported_records' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f19_onboarding_progress RENAME COLUMN imported_records TO imported_records_count;
  END IF;
END $rename$;
ALTER TABLE public.r14_f19_onboarding_progress
  ADD COLUMN IF NOT EXISTS completed_steps JSONB,
  ADD COLUMN IF NOT EXISTS failed_records_count INTEGER,
  ADD COLUMN IF NOT EXISTS import_summary JSONB,
  ADD COLUMN IF NOT EXISTS session_name TEXT,
  ADD COLUMN IF NOT EXISTS template_config JSONB,
  ADD COLUMN IF NOT EXISTS total_steps INTEGER;
DO $rename$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.r14_f20_billing_entitlements'::regclass AND attname = 'metric_name' AND NOT attisdropped) THEN
    ALTER TABLE public.r14_f20_billing_entitlements RENAME COLUMN metric_name TO meter_name;
  END IF;
END $rename$;
ALTER TABLE public.r14_f20_billing_entitlements
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT,
  ADD COLUMN IF NOT EXISTS currency TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS unit_price_cents BIGINT;


-- Preserve named steps from the previous staging migration and give new
-- onboarding sessions an integer cursor.
DO $steps$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
       AND table_name='r14_f19_onboarding_progress' AND column_name='current_step'
       AND data_type = 'character varying') THEN
    ALTER TABLE public.r14_f19_onboarding_progress RENAME COLUMN current_step TO legacy_step;
    ALTER TABLE public.r14_f19_onboarding_progress ADD COLUMN current_step INTEGER NOT NULL DEFAULT 1 CHECK (current_step >= 1);
    UPDATE public.r14_f19_onboarding_progress SET current_step=legacy_step::integer
      WHERE legacy_step ~ '^[1-9][0-9]{0,7}$';
  END IF;
END $steps$;

CREATE UNIQUE INDEX IF NOT EXISTS r14_f01_tenant_row ON public.r14_f01_nutrition_logs (tenant_id, id);
ALTER TABLE public.r14_f01_usage_ledger DROP CONSTRAINT IF EXISTS r14_usage_parent;
ALTER TABLE public.r14_f01_usage_ledger ADD CONSTRAINT r14_usage_parent
  FOREIGN KEY (tenant_id, resource_id) REFERENCES public.r14_f01_nutrition_logs (tenant_id, id) ON DELETE CASCADE;

-- F07 also compares the sync status parameter to a text literal in a CASE.
ALTER TABLE public.r14_f07_offline_workout_sync ALTER COLUMN sync_status TYPE TEXT;
ALTER TABLE public.r14_f07_offline_workout_sync DROP CONSTRAINT IF EXISTS r14_f07_status_size;
ALTER TABLE public.r14_f07_offline_workout_sync ADD CONSTRAINT r14_f07_status_size CHECK (length(sync_status) BETWEEN 1 AND 32);

-- Tenant and feature are independent dimensions. Loss on an unclean database
-- restart is acceptable for short-lived admission state, never for usage data.
CREATE UNLOGGED TABLE IF NOT EXISTS public.r14_runtime_limits (
  tenant_id UUID NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  feature TEXT NOT NULL CHECK (feature ~ '^f(0[1-9]|[1-7][0-9]|80)$'),
  tokens DOUBLE PRECISION NOT NULL CHECK (tokens >= 0),
  last_refill TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  failures TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  degraded BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, feature)
);

-- SQL helpers in rls_policies.sql are first created AFTER fresh migrations.
-- Protect all rows in the interim with owner-only policies using the same GUC.
DO $rls$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'r14_f01_nutrition_logs',
    'r14_f01_usage_ledger',
    'r14_f02_workout_plans',
    'r14_f02_plan_exercises',
    'r14_f03_wearable_sync_jobs',
    'r14_f04_biometric_readiness',
    'r14_f05_coach_client_portals',
    'r14_f05_portal_policies',
    'r14_f06_habit_streaks',
    'r14_f07_offline_workout_sync',
    'r14_f08_zk_health_vault',
    'r14_f09_rebac_policies',
    'r14_f10_ai_routing_traces',
    'r14_f11_telemetry_slo_windows',
    'r14_f12_mcp_tool_invocations',
    'r14_f13_cloudevents_outbox',
    'r14_f14_search_sync_checkpoints',
    'r14_f15_ci_quality_snapshots',
    'r14_f16_api_key_grants',
    'r14_f17_storage_partition_catalog',
    'r14_f18_security_audit_ledger',
    'r14_f19_onboarding_progress',
    'r14_f20_billing_entitlements',
    'rj_sparky_fitness_perf_benchmark_runs_f21',
    'rj_sparky_fitness_collab_crdt_snapshots_f22',
    'rj_sparky_fitness_report_schedules_f23',
    'rj_sparky_fitness_document_export_jobs_f24',
    'rj_sparky_fitness_experiment_assignments_f25',
    'rj_sparky_fitness_comms_delivery_log_f26',
    'rj_sparky_fitness_enterprise_scim_sync_f27',
    'rj_sparky_fitness_graph_sync_entities_f28',
    'rj_sparky_fitness_audio_media_sessions_f29',
    'rj_sparky_fitness_ocr_extraction_jobs_f30',
    'rj_sparky_fitness_deployment_release_meta_f31',
    'rj_sparky_fitness_installed_extensions_f32',
    'rj_sparky_fitness_i18n_override_bundles_f33',
    'rj_sparky_fitness_mobile_sync_cursors_f34',
    'rj_sparky_fitness_autonomous_agent_runs_f35',
    'rj_sparky_fitness_regional_shard_directory_f36',
    'rj_sparky_fitness_ecosystem_federation_links_f37',
    'rj_sparky_fitness_standalone_web_profiles_f38',
    'rj_sparky_fitness_desktop_sync_sessions_f39',
    'rj_sparky_fitness_platform_integration_bindings_f40',
    'rj_sparky_fitness_kalman_tdee_estimates_f41',
    'rj_sparky_fitness_wearable_hub_syncs_f42',
    'rj_sparky_fitness_readiness_strain_scores_f43',
    'rj_sparky_fitness_barcode_label_scans_f44',
    'rj_sparky_fitness_multimodal_meal_logs_f45',
    'rj_sparky_fitness_grocery_meal_plans_f46',
    'rj_sparky_fitness_hypertrophy_deload_plans_f47',
    'rj_sparky_fitness_endurance_race_models_f48',
    'rj_sparky_fitness_trainer_coach_rosters_f49',
    'rj_sparky_fitness_corporate_challenges_f50',
    'rj_sparky_fitness_hr_wellness_roi_f51',
    'rj_sparky_fitness_cycle_synced_plans_f52',
    'rj_sparky_fitness_healthspan_scores_f53',
    'rj_sparky_fitness_fhir_r4_exports_f54',
    'rj_sparky_fitness_offline_sqlite_syncs_f55',
    'rj_sparky_fitness_cgm_biomarker_overlays_f56',
    'rj_sparky_fitness_voice_gym_sessions_f57',
    'rj_sparky_fitness_barbell_form_sessions_f58',
    'rj_sparky_fitness_cbt_habit_loops_f59',
    'rj_sparky_fitness_family_pod_plans_f60',
    'rj_sparky_fitness_client_progress_packs_f61',
    'rj_sparky_fitness_hris_sso_provisioning_f62',
    'rj_sparky_fitness_wellness_stipend_ledger_f63',
    'rj_sparky_fitness_pt_webrtc_sessions_f64',
    'rj_sparky_fitness_circadian_sleep_plans_f65',
    'rj_sparky_fitness_fit_wrapped_reels_f66',
    'rj_sparky_fitness_regional_cuisine_graph_f67',
    'rj_sparky_fitness_menu_macro_recs_f68',
    'rj_sparky_fitness_glp1_protein_guard_f69',
    'rj_sparky_fitness_injury_substitutions_f70',
    'rj_sparky_fitness_sovereign_packs_f71',
    'rj_sparky_fitness_retention_experiments_f72',
    'rj_sparky_fitness_coach_marketplace_f73',
    'rj_sparky_fitness_wellness_mcp_grants_f74',
    'rj_sparky_fitness_hydration_sweat_models_f75',
    'rj_sparky_fitness_whitelabel_gyms_f76',
    'rj_sparky_fitness_population_benchmarks_f77',
    'rj_sparky_fitness_ergonomic_microbreaks_f78',
    'rj_sparky_fitness_openweight_economics_f79',
    'rj_sparky_fitness_autonomous_nl_exec_f80',
    'r14_runtime_limits'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON public.%I', target);
    EXECUTE format($policy$
      CREATE POLICY tenant_isolation_policy ON public.%I FOR ALL
      USING (tenant_id = NULLIF(current_setting('app.authenticated_user_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.authenticated_user_id', true), '')::uuid)
    $policy$, target);
  END LOOP;
END $rls$;
