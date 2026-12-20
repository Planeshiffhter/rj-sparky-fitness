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
