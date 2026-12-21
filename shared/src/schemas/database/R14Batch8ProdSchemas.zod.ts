import { z } from 'zod';

export const R14F36RegionalShardDirectorySchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  home_region: z.string().min(2).max(32),
  replica_regions_json: z.array(z.string()),
  geo_dns_target: z.string().min(1).max(255),
  edge_ttfb_ms: z.number().int().min(0),
  replication_lag_ms: z.number().int().min(0),
  routing_digest: z.string().length(64),
  status: z.enum(['active', 'sla_breach', 'failover', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F37EcosystemFederationLinkSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  partner_org_slug: z.string().min(1).max(128),
  capabilities_json: z.array(z.string()),
  negotiation_ms: z.number().int().min(0),
  handshake_hmac: z.string().length(64),
  status: z.enum(['linked', 'sla_breach', 'revoked', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F38StandaloneWebProfileSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  workspace_slug: z.string().min(1).max(128),
  sso_mode: z.enum(['oidc', 'saml', 'passkey', 'local']),
  onboarding_sec: z.number().int().min(0),
  enabled_routes_json: z.array(z.string()),
  wcag_aa_verified: z.boolean(),
  shell_digest: z.string().length(64),
  status: z.enum(['ready', 'sla_breach', 'degraded', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F39DesktopSyncSessionSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  device_fingerprint_sha256: z.string().length(64),
  os_platform: z.enum(['windows', 'macos', 'linux']),
  airgapped_mode: z.boolean(),
  pending_deltas: z.number().int().min(0),
  sync_latency_ms: z.number().int().min(0),
  vault_cipher: z.string().min(1).max(64),
  status: z.enum(['synced', 'airgapped', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export const R14F40PlatformIntegrationBindingSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  idempotency_key: z.string().min(1).max(255),
  platform_track: z.enum([
    'health_hipaa_vpc',
    'talent_bridge',
    'standalone_only',
  ]),
  sdk_version: z.string().min(1).max(32),
  participating_repos_json: z.array(z.string()),
  workflow_steps_json: z.array(z.record(z.string(), z.unknown())),
  standalone_guaranteed: z.boolean(),
  bootstrap_ms: z.number().int().min(0),
  contract_digest: z.string().length(64),
  status: z.enum(['integrated', 'standalone', 'sla_breach', 'deleted']),
  version: z.number().int().min(1),
  payload_json: z.record(z.string(), z.unknown()),
  audit_checksum: z.string().length(64),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.coerce.date().nullable(),
});

export type R14F36RegionalShardDirectory = z.infer<
  typeof R14F36RegionalShardDirectorySchema
>;
export type R14F37EcosystemFederationLink = z.infer<
  typeof R14F37EcosystemFederationLinkSchema
>;
export type R14F38StandaloneWebProfile = z.infer<
  typeof R14F38StandaloneWebProfileSchema
>;
export type R14F39DesktopSyncSession = z.infer<
  typeof R14F39DesktopSyncSessionSchema
>;
export type R14F40PlatformIntegrationBinding = z.infer<
  typeof R14F40PlatformIntegrationBindingSchema
>;
