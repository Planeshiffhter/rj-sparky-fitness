export interface F61ClientProgressPackItem {
  id: string;
  client_label: string;
  template_id: string;
  coach_weekly_use_pct: number;
  white_label_brand: string;
  status: string;
  version: number;
}

export interface F62HrisSsoItem {
  id: string;
  hris_provider: string;
  protocol_mode: string;
  synced_member_count: number;
  onboarding_minutes: number;
  status: string;
  version: number;
}

export interface F63WellnessStipendItem {
  id: string;
  reward_channel: string;
  points_redeemed: number;
  gmv_cents: number;
  platform_fee_cents: number;
  status: string;
  version: number;
}

export interface F64PtWebrtcItem {
  id: string;
  room_code: string;
  media_mode: string;
  bandwidth_kbps: number;
  status: string;
  version: number;
}

export interface F65CircadianSleepItem {
  id: string;
  schedule_mode: string;
  timezone_shift_hours: number;
  avg_sleep_gain_minutes: number;
  light_exposure_window: string;
  status: string;
  version: number;
}

export interface Batch13HealthStatus {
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

export const batch13ProdApi = {
  getHealth: async (): Promise<Batch13HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/client-progress-pdf-packs/healthz',
      '/api/v2/prod/hris-sso-provisioning/healthz',
      '/api/v2/prod/wellness-stipend-marketplace/healthz',
      '/api/v2/prod/pt-webrtc-checkins/healthz',
      '/api/v2/prod/sleep-circadian-optimizer/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch13HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listClientPacks: () =>
    apiJson<ListResponse<F61ClientProgressPackItem>>(
      '/api/v2/prod/client-progress-pdf-packs',
      { method: 'GET' }
    ),
  createClientPack: (payload: {
    client_label: string;
    template_id: string;
    coach_weekly_use_pct: number;
    white_label_brand: string;
    r38_narrative_enabled: boolean;
    coach_token_scoped: boolean;
  }) =>
    apiJson<SingleItemResponse<F61ClientProgressPackItem>>(
      '/api/v2/prod/client-progress-pdf-packs',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteClientPack: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/client-progress-pdf-packs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listHrisSyncs: () =>
    apiJson<ListResponse<F62HrisSsoItem>>(
      '/api/v2/prod/hris-sso-provisioning',
      { method: 'GET' }
    ),
  createHrisSync: (payload: {
    hris_provider: 'workday' | 'okta' | 'bamboohr';
    protocol_mode: 'scim_2_0' | 'oidc';
    synced_member_count: number;
    onboarding_minutes: number;
    pii_minimized: boolean;
    connector_retry_count: number;
  }) =>
    apiJson<SingleItemResponse<F62HrisSsoItem>>(
      '/api/v2/prod/hris-sso-provisioning',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteHrisSync: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/hris-sso-provisioning/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listStipendRedemptions: () =>
    apiJson<ListResponse<F63WellnessStipendItem>>(
      '/api/v2/prod/wellness-stipend-marketplace',
      { method: 'GET' }
    ),
  createStipendRedemption: (payload: {
    reward_channel: 'gift_card' | 'hsa' | 'gear_stipend';
    points_redeemed: number;
    gmv_cents: number;
    reward_redemption_pct: number;
    wearable_verified: boolean;
    fraud_check_passed: boolean;
  }) =>
    apiJson<SingleItemResponse<F63WellnessStipendItem>>(
      '/api/v2/prod/wellness-stipend-marketplace',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteStipendRedemption: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/wellness-stipend-marketplace/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listWebrtcSessions: () =>
    apiJson<ListResponse<F64PtWebrtcItem>>('/api/v2/prod/pt-webrtc-checkins', {
      method: 'GET',
    }),
  createWebrtcSession: (payload: {
    room_code: string;
    bandwidth_kbps: number;
    coach_adoption_pct: number;
    e2ee_consent_granted: boolean;
    r38_notes_enabled: boolean;
  }) =>
    apiJson<SingleItemResponse<F64PtWebrtcItem>>(
      '/api/v2/prod/pt-webrtc-checkins',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteWebrtcSession: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/pt-webrtc-checkins/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listCircadianPlans: () =>
    apiJson<ListResponse<F65CircadianSleepItem>>(
      '/api/v2/prod/sleep-circadian-optimizer',
      { method: 'GET' }
    ),
  createCircadianPlan: (payload: {
    schedule_mode: 'standard' | 'shift_work' | 'jet_lag';
    timezone_shift_hours: number;
    avg_sleep_gain_minutes: number;
    light_exposure_window: string;
    local_telemetry_only: boolean;
    trend_over_absolute: boolean;
  }) =>
    apiJson<SingleItemResponse<F65CircadianSleepItem>>(
      '/api/v2/prod/sleep-circadian-optimizer',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCircadianPlan: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/sleep-circadian-optimizer/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
