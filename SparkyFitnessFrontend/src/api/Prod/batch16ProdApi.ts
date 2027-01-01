export interface F76WhiteLabelGymItem {
  id: string;
  gym_brand_name: string;
  custom_domain: string;
  active_white_label_gyms_count: number;
  status: string;
  version: number;
}

export interface F77PopulationBenchmarkItem {
  id: string;
  cohort_segment: string;
  epsilon_dp_budget: number;
  active_ent_contracts_count: number;
  status: string;
  version: number;
}

export interface F78ErgonomicMicrobreakItem {
  id: string;
  drill_name: string;
  weekly_b2b_dau_pct: number;
  break_duration_seconds: number;
  status: string;
  version: number;
}

export interface F79OpenWeightEconomicsItem {
  id: string;
  model_id: string;
  gpu_tier: string;
  cost_per_active_user_usd: number;
  gross_margin_pct: number;
  status: string;
  version: number;
}

export interface F80AutonomousNlExecItem {
  id: string;
  tool_action: string;
  natural_language_intent: string;
  execution_latency_ms: number;
  status: string;
  version: number;
}

export interface Batch16HealthStatus {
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

export const batch16ProdApi = {
  getHealth: async (): Promise<Batch16HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/whitelabel-gym-studio/healthz',
      '/api/v2/prod/population-wellness-benchmark/healthz',
      '/api/v2/prod/ergonomic-micro-breaks/healthz',
      '/api/v2/prod/openweight-ai-economics/healthz',
      '/api/v2/prod/autonomous-nl-execution/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch16HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listWhiteLabelGyms: () =>
    apiJson<ListResponse<F76WhiteLabelGymItem>>(
      '/api/v2/prod/whitelabel-gym-studio',
      { method: 'GET' }
    ),
  createWhiteLabelGym: (payload: {
    gym_brand_name: string;
    custom_domain: string;
    theme_primary_hex: string;
    r22_tenant_isolated: boolean;
    pwa_wrapper_enabled: boolean;
    active_white_label_gyms_count: number;
    monthly_fee_usd: number;
  }) =>
    apiJson<SingleItemResponse<F76WhiteLabelGymItem>>(
      '/api/v2/prod/whitelabel-gym-studio',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteWhiteLabelGym: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/whitelabel-gym-studio/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listBenchmarks: () =>
    apiJson<ListResponse<F77PopulationBenchmarkItem>>(
      '/api/v2/prod/population-wellness-benchmark',
      { method: 'GET' }
    ),
  createBenchmark: (payload: {
    cohort_segment: string;
    epsilon_dp_budget: number;
    opt_in_verified: boolean;
    active_ent_contracts_count: number;
    benchmark_metric_value: number;
  }) =>
    apiJson<SingleItemResponse<F77PopulationBenchmarkItem>>(
      '/api/v2/prod/population-wellness-benchmark',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteBenchmark: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/population-wellness-benchmark/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listMicrobreaks: () =>
    apiJson<ListResponse<F78ErgonomicMicrobreakItem>>(
      '/api/v2/prod/ergonomic-micro-breaks',
      { method: 'GET' }
    ),
  createMicrobreak: (payload: {
    drill_name: string;
    local_only_idle_detection: boolean;
    calendar_quiet_hours_respected: boolean;
    weekly_b2b_dau_pct: number;
    break_duration_seconds: number;
  }) =>
    apiJson<SingleItemResponse<F78ErgonomicMicrobreakItem>>(
      '/api/v2/prod/ergonomic-micro-breaks',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteMicrobreak: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/ergonomic-micro-breaks/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listOpenWeightModels: () =>
    apiJson<ListResponse<F79OpenWeightEconomicsItem>>(
      '/api/v2/prod/openweight-ai-economics',
      { method: 'GET' }
    ),
  createOpenWeightModel: (payload: {
    model_id: string;
    weight_license: string;
    gpu_tier: 'budget_l4' | 'balanced_a40' | 'enterprise_h100';
    cost_per_active_user_usd: number;
    gross_margin_pct: number;
    qwen3_guard_enabled: boolean;
  }) =>
    apiJson<SingleItemResponse<F79OpenWeightEconomicsItem>>(
      '/api/v2/prod/openweight-ai-economics',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteOpenWeightModel: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/openweight-ai-economics/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listAutonomousExecs: () =>
    apiJson<ListResponse<F80AutonomousNlExecItem>>(
      '/api/v2/prod/autonomous-nl-execution',
      { method: 'GET' }
    ),
  createAutonomousExec: (payload: {
    tool_action:
      | 'sync_garmin_biometrics'
      | 'log_meal_photo_macros'
      | 'trigger_ha_wellness_scene'
      | 'adapt_training_block'
      | 'export_clinician_summary';
    natural_language_intent: string;
    r38_private_model_routed: boolean;
    r03_durable_cron_enabled: boolean;
    execution_latency_ms: number;
  }) =>
    apiJson<SingleItemResponse<F80AutonomousNlExecItem>>(
      '/api/v2/prod/autonomous-nl-execution',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteAutonomousExec: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/autonomous-nl-execution/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
