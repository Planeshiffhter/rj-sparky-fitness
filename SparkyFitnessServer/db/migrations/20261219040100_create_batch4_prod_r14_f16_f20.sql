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
