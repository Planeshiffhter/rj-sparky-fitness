export interface F71SovereignPackItem {
  id: string;
  deployment_mode: string;
  docker_pull_count: number;
  air_gapped_verified: boolean;
  status: string;
  version: number;
}

export interface F72RetentionExperimentItem {
  id: string;
  experiment_key: string;
  global_frequency_cap_per_day: number;
  experiments_per_quarter: number;
  status: string;
  version: number;
}

export interface F73CoachMarketplaceItem {
  id: string;
  program_title: string;
  coach_rating_score: number;
  program_price_cents: number;
  platform_take_cents: number;
  status: string;
  version: number;
}

export interface F74WellnessMcpItem {
  id: string;
  agent_client_name: string;
  pro_mcp_adoption_pct: number;
  status: string;
  version: number;
}

export interface F75HydrationSweatItem {
  id: string;
  ambient_temp_c: number;
  sweat_rate_l_per_hr: number;
  sodium_mg_per_hr: number;
  fluid_loss_error_pct: number;
  status: string;
  version: number;
}

export interface Batch15HealthStatus {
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

export const batch15ProdApi = {
  getHealth: async (): Promise<Batch15HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/sovereign-docker-helm/healthz',
      '/api/v2/prod/retention-experiment-lab/healthz',
      '/api/v2/prod/coach-marketplace-store/healthz',
      '/api/v2/prod/personal-wellness-mcp/healthz',
      '/api/v2/prod/hydration-sweat-modeler/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch15HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listSovereignPacks: () =>
    apiJson<ListResponse<F71SovereignPackItem>>(
      '/api/v2/prod/sovereign-docker-helm',
      { method: 'GET' }
    ),
  createSovereignPack: (payload: {
    deployment_mode: 'docker_single' | 'helm_vpc' | 'air_gapped_bundle';
    ollama_local_enabled: boolean;
    air_gapped_verified: boolean;
    docker_pull_count: number;
    paid_ent_sla_tier: boolean;
  }) =>
    apiJson<SingleItemResponse<F71SovereignPackItem>>(
      '/api/v2/prod/sovereign-docker-helm',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteSovereignPack: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/sovereign-docker-helm/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listExperiments: () =>
    apiJson<ListResponse<F72RetentionExperimentItem>>(
      '/api/v2/prod/retention-experiment-lab',
      { method: 'GET' }
    ),
  createExperiment: (payload: {
    experiment_key: string;
    cohort_anonymized: boolean;
    global_frequency_cap_per_day: number;
    experiments_per_quarter: number;
    free_to_pro_lift_pct: number;
  }) =>
    apiJson<SingleItemResponse<F72RetentionExperimentItem>>(
      '/api/v2/prod/retention-experiment-lab',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteExperiment: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/retention-experiment-lab/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listCoachPrograms: () =>
    apiJson<ListResponse<F73CoachMarketplaceItem>>(
      '/api/v2/prod/coach-marketplace-store',
      { method: 'GET' }
    ),
  createCoachProgram: (payload: {
    program_title: string;
    r19_cert_verified: boolean;
    coach_rating_score: number;
    program_price_cents: number;
    annualized_gmv_usd: number;
  }) =>
    apiJson<SingleItemResponse<F73CoachMarketplaceItem>>(
      '/api/v2/prod/coach-marketplace-store',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCoachProgram: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/coach-marketplace-store/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listMcpGrants: () =>
    apiJson<ListResponse<F74WellnessMcpItem>>(
      '/api/v2/prod/personal-wellness-mcp',
      { method: 'GET' }
    ),
  createMcpGrant: (payload: {
    agent_client_name: string;
    metric_scope_list: string[];
    r22_oauth_scoped: boolean;
    r38_firewall_passed: boolean;
    pro_mcp_adoption_pct: number;
  }) =>
    apiJson<SingleItemResponse<F74WellnessMcpItem>>(
      '/api/v2/prod/personal-wellness-mcp',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteMcpGrant: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/personal-wellness-mcp/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listHydrationModels: () =>
    apiJson<ListResponse<F75HydrationSweatItem>>(
      '/api/v2/prod/hydration-sweat-modeler',
      { method: 'GET' }
    ),
  createHydrationModel: (payload: {
    ambient_temp_c: number;
    sweat_rate_l_per_hr: number;
    sodium_mg_per_hr: number;
    fluid_loss_error_pct: number;
    coarse_weather_loc_only: boolean;
    weigh_in_calibrated: boolean;
  }) =>
    apiJson<SingleItemResponse<F75HydrationSweatItem>>(
      '/api/v2/prod/hydration-sweat-modeler',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteHydrationModel: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/hydration-sweat-modeler/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
