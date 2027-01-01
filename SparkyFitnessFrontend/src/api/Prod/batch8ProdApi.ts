export interface F36RegionalShardItem {
  id: string;
  home_region: string;
  geo_dns_target: string;
  edge_ttfb_ms: number;
  replication_lag_ms: number;
  status: string;
  version: number;
}

export interface F37FederationLinkItem {
  id: string;
  partner_org_slug: string;
  negotiation_ms: number;
  status: string;
  version: number;
}

export interface F38WebProfileItem {
  id: string;
  workspace_slug: string;
  sso_mode: string;
  onboarding_sec: number;
  wcag_aa_verified: boolean;
  status: string;
  version: number;
}

export interface F39DesktopSessionItem {
  id: string;
  os_platform: string;
  airgapped_mode: boolean;
  pending_deltas: number;
  sync_latency_ms: number;
  status: string;
  version: number;
}

export interface F40PlatformBindingItem {
  id: string;
  platform_track: string;
  sdk_version: string;
  bootstrap_ms: number;
  standalone_guaranteed: boolean;
  status: string;
  version: number;
}

export interface Batch8HealthStatus {
  feature: string;
  status: string;
  degraded: boolean;
}

interface ListResponse<T> {
  items: T[];
  count: number;
  degraded_fallback_used?: boolean;
}

interface SingleItemResponse<T> {
  item: T;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const body = (await response.json()) as T & {
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(
      body.error?.message ?? `Request failed with status ${response.status}`
    );
  }
  return body;
}

export const batch8ProdApi = {
  getHealth: async (): Promise<Batch8HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/multi-region/healthz',
      '/api/v2/prod/federation/healthz',
      '/api/v2/prod/standalone-web/healthz',
      '/api/v2/prod/standalone-desktop/healthz',
      '/api/v2/prod/platform-integration/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch8HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listShards: () =>
    apiJson<ListResponse<F36RegionalShardItem>>(
      '/api/v2/prod/multi-region/shards',
      { method: 'GET' }
    ),
  createShard: (payload: {
    home_region: string;
    replica_regions: string[];
    geo_dns_target: string;
    edge_ttfb_ms: number;
  }) =>
    apiJson<SingleItemResponse<F36RegionalShardItem>>(
      '/api/v2/prod/multi-region/shards',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteShard: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/multi-region/shards/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listFederationLinks: () =>
    apiJson<ListResponse<F37FederationLinkItem>>(
      '/api/v2/prod/federation/links',
      { method: 'GET' }
    ),
  createFederationLink: (payload: {
    partner_org_slug: string;
    capabilities: string[];
    negotiation_ms: number;
  }) =>
    apiJson<SingleItemResponse<F37FederationLinkItem>>(
      '/api/v2/prod/federation/links',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteFederationLink: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/federation/links/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listWebProfiles: () =>
    apiJson<ListResponse<F38WebProfileItem>>(
      '/api/v2/prod/standalone-web/profiles',
      { method: 'GET' }
    ),
  createWebProfile: (payload: {
    workspace_slug: string;
    sso_mode: 'oidc' | 'saml' | 'passkey' | 'local';
    onboarding_sec: number;
    enabled_routes: string[];
  }) =>
    apiJson<SingleItemResponse<F38WebProfileItem>>(
      '/api/v2/prod/standalone-web/profiles',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteWebProfile: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/standalone-web/profiles/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listDesktopSessions: () =>
    apiJson<ListResponse<F39DesktopSessionItem>>(
      '/api/v2/prod/standalone-desktop/sessions',
      { method: 'GET' }
    ),
  createDesktopSession: (payload: {
    device_identifier: string;
    os_platform: 'windows' | 'macos' | 'linux';
    airgapped_mode: boolean;
    sync_latency_ms: number;
  }) =>
    apiJson<SingleItemResponse<F39DesktopSessionItem>>(
      '/api/v2/prod/standalone-desktop/sessions',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteDesktopSession: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/standalone-desktop/sessions/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listPlatformBindings: () =>
    apiJson<ListResponse<F40PlatformBindingItem>>(
      '/api/v2/prod/platform-integration/bindings',
      { method: 'GET' }
    ),
  createPlatformBinding: (payload: {
    platform_track: 'health_hipaa_vpc' | 'talent_bridge' | 'standalone_only';
    sdk_version: string;
    participating_repos: string[];
    workflow_steps: { id: string; action: string; depends_on?: string[] }[];
    standalone_guaranteed: boolean;
    bootstrap_ms: number;
  }) =>
    apiJson<SingleItemResponse<F40PlatformBindingItem>>(
      '/api/v2/prod/platform-integration/bindings',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deletePlatformBinding: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/platform-integration/bindings/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
