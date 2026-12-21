export interface F46GroceryMealPlanItem {
  id: string;
  plan_title: string;
  weekly_budget_cents: number;
  estimated_cost_cents: number;
  target_protein_g: number;
  status: string;
  version: number;
}

export interface F47HypertrophyPlanItem {
  id: string;
  mesocycle_name: string;
  weekly_sets: number;
  estimated_1rm_kg: number;
  target_rpe: number;
  auto_deload_triggered: boolean;
  status: string;
  version: number;
}

export interface F48EnduranceRaceItem {
  id: string;
  race_distance: string;
  trimp_source: string;
  ctl_score: number;
  atl_score: number;
  predicted_finish_sec: number;
  status: string;
  version: number;
}

export interface F49TrainerRosterItem {
  id: string;
  roster_name: string;
  active_client_count: number;
  weekly_checkin_cadence: string;
  status: string;
  version: number;
}

export interface F50CorporateChallengeItem {
  id: string;
  challenge_name: string;
  participant_count: number;
  participation_rate_pct: number;
  status: string;
  version: number;
}

export interface Batch10HealthStatus {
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

export const batch10ProdApi = {
  getHealth: async (): Promise<Batch10HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/grocery-meal-planner/healthz',
      '/api/v2/prod/hypertrophy-deload-coach/healthz',
      '/api/v2/prod/endurance-ctl-atl/healthz',
      '/api/v2/prod/trainer-coach-portal/healthz',
      '/api/v2/prod/corporate-wellness-challenges/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch10HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listGroceryPlans: () =>
    apiJson<ListResponse<F46GroceryMealPlanItem>>(
      '/api/v2/prod/grocery-meal-planner/plans',
      { method: 'GET' }
    ),
  createGroceryPlan: (payload: {
    plan_title: string;
    weekly_budget_cents: number;
    estimated_cost_cents: number;
    target_protein_g: number;
    excluded_allergens: string[];
    plan_allergens: string[];
    plans_per_week_rate: number;
  }) =>
    apiJson<SingleItemResponse<F46GroceryMealPlanItem>>(
      '/api/v2/prod/grocery-meal-planner/plans',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteGroceryPlan: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/grocery-meal-planner/plans/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listHypertrophyPlans: () =>
    apiJson<ListResponse<F47HypertrophyPlanItem>>(
      '/api/v2/prod/hypertrophy-deload-coach',
      { method: 'GET' }
    ),
  createHypertrophyPlan: (payload: {
    mesocycle_name: string;
    weekly_sets: number;
    estimated_1rm_kg: number;
    target_rpe: number;
    injury_risk_flag: boolean;
    pr_progression_pct: number;
  }) =>
    apiJson<SingleItemResponse<F47HypertrophyPlanItem>>(
      '/api/v2/prod/hypertrophy-deload-coach',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteHypertrophyPlan: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/hypertrophy-deload-coach/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listEnduranceModels: () =>
    apiJson<ListResponse<F48EnduranceRaceItem>>(
      '/api/v2/prod/endurance-ctl-atl',
      { method: 'GET' }
    ),
  createEnduranceModel: (payload: {
    race_distance: '5k' | '10k' | 'half_marathon' | 'marathon';
    trimp_score: number;
    is_indoor_run: boolean;
    gps_privacy_zone_radius_m: number;
    prediction_error_pct: number;
  }) =>
    apiJson<SingleItemResponse<F48EnduranceRaceItem>>(
      '/api/v2/prod/endurance-ctl-atl',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteEnduranceModel: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/endurance-ctl-atl/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listTrainerRosters: () =>
    apiJson<ListResponse<F49TrainerRosterItem>>(
      '/api/v2/prod/trainer-coach-portal',
      { method: 'GET' }
    ),
  createTrainerRoster: (payload: {
    roster_name: string;
    active_client_count: number;
    client_consent_granted: boolean;
    raw_invite_token: string;
    weekly_checkin_cadence: 'daily' | 'weekly' | 'biweekly';
  }) =>
    apiJson<SingleItemResponse<F49TrainerRosterItem>>(
      '/api/v2/prod/trainer-coach-portal',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteTrainerRoster: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/trainer-coach-portal/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listCorporateChallenges: () =>
    apiJson<ListResponse<F50CorporateChallengeItem>>(
      '/api/v2/prod/corporate-wellness-challenges',
      { method: 'GET' }
    ),
  createCorporateChallenge: (payload: {
    challenge_name: string;
    participant_count: number;
    participation_rate_pct: number;
    max_daily_steps_per_user: number;
    anti_cheat_verified: boolean;
  }) =>
    apiJson<SingleItemResponse<F50CorporateChallengeItem>>(
      '/api/v2/prod/corporate-wellness-challenges',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCorporateChallenge: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/corporate-wellness-challenges/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
