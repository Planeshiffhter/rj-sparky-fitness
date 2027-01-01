export interface F66FitWrappedReelItem {
  id: string;
  recap_month: string;
  aspect_ratio: string;
  social_share_rate_pct: number;
  status: string;
  version: number;
}

export interface F67RegionalCuisineItem {
  id: string;
  region_code: string;
  dish_name: string;
  macro_accuracy_pct: number;
  confidence_band_pct: number;
  status: string;
  version: number;
}

export interface F68MenuMacroItem {
  id: string;
  restaurant_label: string;
  top_dish_recommendation: string;
  monthly_usage_count: number;
  status: string;
  version: number;
}

export interface F69Glp1ProteinItem {
  id: string;
  protein_g_per_kg: number;
  resistance_sessions_per_week: number;
  status: string;
  version: number;
}

export interface F70InjurySubstitutionItem {
  id: string;
  affected_joint: string;
  pain_severity_score: number;
  original_exercise: string;
  substituted_exercise: string;
  doctor_referral_triggered: boolean;
  status: string;
  version: number;
}

export interface Batch14HealthStatus {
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

export const batch14ProdApi = {
  getHealth: async (): Promise<Batch14HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/fit-wrapped-reels/healthz',
      '/api/v2/prod/regional-cuisine-graph/healthz',
      '/api/v2/prod/restaurant-menu-macro/healthz',
      '/api/v2/prod/glp1-protein-guard/healthz',
      '/api/v2/prod/injury-workout-substitution/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch14HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listFitWrappedReels: () =>
    apiJson<ListResponse<F66FitWrappedReelItem>>(
      '/api/v2/prod/fit-wrapped-reels',
      { method: 'GET' }
    ),
  createFitWrappedReel: (payload: {
    recap_month: string;
    aspect_ratio: '9:16';
    social_share_rate_pct: number;
    opt_in_anonymized_share: boolean;
    spot_k8s_batched: boolean;
    r38_highlight_script_enabled: boolean;
  }) =>
    apiJson<SingleItemResponse<F66FitWrappedReelItem>>(
      '/api/v2/prod/fit-wrapped-reels',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteFitWrappedReel: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/fit-wrapped-reels/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listRegionalDishes: () =>
    apiJson<ListResponse<F67RegionalCuisineItem>>(
      '/api/v2/prod/regional-cuisine-graph',
      { method: 'GET' }
    ),
  createRegionalDish: (payload: {
    region_code: 'india' | 'apac' | 'latam' | 'mena';
    dish_name: string;
    macro_accuracy_pct: number;
    confidence_band_pct: number;
    community_verified: boolean;
    r42_ontology_linked: boolean;
  }) =>
    apiJson<SingleItemResponse<F67RegionalCuisineItem>>(
      '/api/v2/prod/regional-cuisine-graph',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteRegionalDish: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/regional-cuisine-graph/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listMenuRecs: () =>
    apiJson<ListResponse<F68MenuMacroItem>>(
      '/api/v2/prod/restaurant-menu-macro',
      { method: 'GET' }
    ),
  createMenuRec: (payload: {
    restaurant_label: string;
    top_dish_recommendation: string;
    monthly_usage_count: number;
    ephemeral_image_purged: boolean;
    r42_ingredient_fallback_used: boolean;
    r38_swap_suggested: boolean;
  }) =>
    apiJson<SingleItemResponse<F68MenuMacroItem>>(
      '/api/v2/prod/restaurant-menu-macro',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteMenuRec: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/restaurant-menu-macro/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listGlp1Guards: () =>
    apiJson<ListResponse<F69Glp1ProteinItem>>(
      '/api/v2/prod/glp1-protein-guard',
      {
        method: 'GET',
      }
    ),
  createGlp1Guard: (payload: {
    protein_g_per_kg: number;
    resistance_sessions_per_week: number;
    non_prescribing_wellness_only: boolean;
    r38_low_appetite_meals_enabled: boolean;
  }) =>
    apiJson<SingleItemResponse<F69Glp1ProteinItem>>(
      '/api/v2/prod/glp1-protein-guard',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteGlp1Guard: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/glp1-protein-guard/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listInjurySubstitutions: () =>
    apiJson<ListResponse<F70InjurySubstitutionItem>>(
      '/api/v2/prod/injury-workout-substitution',
      { method: 'GET' }
    ),
  createInjurySubstitution: (payload: {
    affected_joint: string;
    pain_severity_score: number;
    original_exercise: string;
    substituted_exercise: string;
    plan_continuity_pct: number;
    non_diagnostic_acknowledged: boolean;
  }) =>
    apiJson<SingleItemResponse<F70InjurySubstitutionItem>>(
      '/api/v2/prod/injury-workout-substitution',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteInjurySubstitution: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/injury-workout-substitution/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
