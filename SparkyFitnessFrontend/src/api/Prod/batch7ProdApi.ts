export interface F31ReleaseItem {
  id: string;
  release_tag: string;
  helm_chart_version: string;
  cold_boot_sec: number;
  airgapped_verified: boolean;
  status: string;
  version: number;
}

export interface F32ExtensionItem {
  id: string;
  plugin_slug: string;
  cold_start_ms: number;
  status: string;
  version: number;
}

export interface F33I18nBundleItem {
  id: string;
  locale_code: string;
  direction: string;
  bundle_gzip_bytes: number;
  status: string;
  version: number;
}

export interface F34PwaCursorItem {
  id: string;
  device_key: string;
  cursor_token: string;
  pending_mutations: number;
  lighthouse_pwa_score: number;
  status: string;
  version: number;
}

export interface F35AgentRunItem {
  id: string;
  plan_key: string;
  max_steps: number;
  spinup_ms: number;
  status: string;
  version: number;
}

export interface Batch7HealthStatus {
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

export const batch7ProdApi = {
  getHealth: async (): Promise<Batch7HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/sovereign-deploy/healthz',
      '/api/v2/prod/plugin-runtime/healthz',
      '/api/v2/prod/i18n-compliance/healthz',
      '/api/v2/prod/pwa-sync/healthz',
      '/api/v2/prod/autonomous-agent-v2/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch7HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listReleases: () =>
    apiJson<ListResponse<F31ReleaseItem>>(
      '/api/v2/prod/sovereign-deploy/releases',
      { method: 'GET' }
    ),
  createRelease: (payload: {
    release_tag: string;
    helm_chart_version: string;
    cold_boot_sec: number;
  }) =>
    apiJson<SingleItemResponse<F31ReleaseItem>>(
      '/api/v2/prod/sovereign-deploy/releases',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteRelease: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/sovereign-deploy/releases/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listExtensions: () =>
    apiJson<ListResponse<F32ExtensionItem>>(
      '/api/v2/prod/plugin-runtime/extensions',
      { method: 'GET' }
    ),
  createExtension: (payload: {
    plugin_slug: string;
    capabilities: string[];
    cold_start_ms: number;
  }) =>
    apiJson<SingleItemResponse<F32ExtensionItem>>(
      '/api/v2/prod/plugin-runtime/extensions',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteExtension: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/plugin-runtime/extensions/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listI18nBundles: () =>
    apiJson<ListResponse<F33I18nBundleItem>>(
      '/api/v2/prod/i18n-compliance/bundles',
      { method: 'GET' }
    ),
  createI18nBundle: (payload: {
    locale_code: string;
    region_compliance_profile: string;
    bundle_gzip_bytes: number;
  }) =>
    apiJson<SingleItemResponse<F33I18nBundleItem>>(
      '/api/v2/prod/i18n-compliance/bundles',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteI18nBundle: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/i18n-compliance/bundles/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listPwaCursors: () =>
    apiJson<ListResponse<F34PwaCursorItem>>('/api/v2/prod/pwa-sync/cursors', {
      method: 'GET',
    }),
  createPwaCursor: (payload: {
    device_key: string;
    cursor_token: string;
    pending_mutations: number;
    lighthouse_pwa_score: number;
    push_endpoint: string;
  }) =>
    apiJson<SingleItemResponse<F34PwaCursorItem>>(
      '/api/v2/prod/pwa-sync/cursors',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deletePwaCursor: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/pwa-sync/cursors/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listAgentRuns: () =>
    apiJson<ListResponse<F35AgentRunItem>>(
      '/api/v2/prod/autonomous-agent-v2/runs',
      { method: 'GET' }
    ),
  createAgentRun: (payload: {
    plan_key: string;
    max_steps: number;
    spinup_ms: number;
    steps: { id: string; action: string; depends_on?: string[] }[];
  }) =>
    apiJson<SingleItemResponse<F35AgentRunItem>>(
      '/api/v2/prod/autonomous-agent-v2/runs',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteAgentRun: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/autonomous-agent-v2/runs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
