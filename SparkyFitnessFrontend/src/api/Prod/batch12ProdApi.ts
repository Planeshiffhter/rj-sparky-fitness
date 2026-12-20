export interface F56CgmBiomarkerItem {
  id: string;
  sensor_source: string;
  avg_glucose_mg_dl: number;
  time_in_range_pct: number;
  wellness_disclaimer: string;
  status: string;
  version: number;
}

export interface F57VoiceGymItem {
  id: string;
  exercise_name: string;
  logged_reps: number;
  logged_weight_kg: number;
  voice_log_latency_ms: number;
  status: string;
  version: number;
}

export interface F58BarbellFormItem {
  id: string;
  lift_type: string;
  mean_bar_velocity_mps: number;
  tracking_fps: number;
  status: string;
  version: number;
}

export interface F59CbtHabitItem {
  id: string;
  habit_cue_label: string;
  tone_variant: string;
  weekend_binge_reduction_pct: number;
  status: string;
  version: number;
}

export interface F60FamilyPodItem {
  id: string;
  pod_name: string;
  member_count: number;
  hide_weight_default: boolean;
  status: string;
  version: number;
}

export interface Batch12HealthStatus {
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

export const batch12ProdApi = {
  getHealth: async (): Promise<Batch12HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/cgm-biomarker-overlay/healthz',
      '/api/v2/prod/voice-gym-coach/healthz',
      '/api/v2/prod/barbell-form-analyzer/healthz',
      '/api/v2/prod/cbt-habit-coach/healthz',
      '/api/v2/prod/family-accountability-pods/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch12HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listCgmOverlays: () =>
    apiJson<ListResponse<F56CgmBiomarkerItem>>(
      '/api/v2/prod/cgm-biomarker-overlay',
      { method: 'GET' }
    ),
  createCgmOverlay: (payload: {
    sensor_source: 'dexcom' | 'libre' | 'r34_lab_pdf';
    avg_glucose_mg_dl: number;
    time_in_range_pct: number;
    lab_upload_conv_pct: number;
    e2ee_cipher_algo: 'AES-256-GCM';
    ciphertext_b64: string;
    iv_b64: string;
  }) =>
    apiJson<SingleItemResponse<F56CgmBiomarkerItem>>(
      '/api/v2/prod/cgm-biomarker-overlay',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCgmOverlay: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/cgm-biomarker-overlay/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listVoiceSessions: () =>
    apiJson<ListResponse<F57VoiceGymItem>>('/api/v2/prod/voice-gym-coach', {
      method: 'GET',
    }),
  createVoiceSession: (payload: {
    locale_code: string;
    exercise_name: string;
    logged_reps: number;
    logged_weight_kg: number;
    voice_log_latency_ms: number;
    vad_noise_gate_enabled: boolean;
    ephemeral_audio_purged: boolean;
  }) =>
    apiJson<SingleItemResponse<F57VoiceGymItem>>(
      '/api/v2/prod/voice-gym-coach',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteVoiceSession: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/voice-gym-coach/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listBarbellSessions: () =>
    apiJson<ListResponse<F58BarbellFormItem>>(
      '/api/v2/prod/barbell-form-analyzer',
      { method: 'GET' }
    ),
  createBarbellSession: (payload: {
    lift_type: 'squat' | 'bench' | 'deadlift' | 'overhead_press';
    mean_bar_velocity_mps: number;
    bar_path_deviation_mm: number;
    tracking_fps: number;
    framing_confidence_pct: number;
    on_device_only: boolean;
  }) =>
    apiJson<SingleItemResponse<F58BarbellFormItem>>(
      '/api/v2/prod/barbell-form-analyzer',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteBarbellSession: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/barbell-form-analyzer/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listCbtHabits: () =>
    apiJson<ListResponse<F59CbtHabitItem>>('/api/v2/prod/cbt-habit-coach', {
      method: 'GET',
    }),
  createCbtHabit: (payload: {
    habit_cue_label: string;
    tone_variant: 'empathetic_coach' | 'neutral_scientist' | 'celebratory_peer';
    journal_e2ee_encrypted: boolean;
    weekend_binge_reduction_pct: number;
  }) =>
    apiJson<SingleItemResponse<F59CbtHabitItem>>(
      '/api/v2/prod/cbt-habit-coach',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCbtHabit: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/cbt-habit-coach/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listFamilyPods: () =>
    apiJson<ListResponse<F60FamilyPodItem>>(
      '/api/v2/prod/family-accountability-pods',
      { method: 'GET' }
    ),
  createFamilyPod: (payload: {
    pod_name: string;
    member_count: number;
    avg_members_per_pod: number;
    hide_weight_default: boolean;
    per_metric_acl_enabled: boolean;
  }) =>
    apiJson<SingleItemResponse<F60FamilyPodItem>>(
      '/api/v2/prod/family-accountability-pods',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteFamilyPod: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/family-accountability-pods/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
