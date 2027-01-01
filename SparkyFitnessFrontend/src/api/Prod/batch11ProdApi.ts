export interface F51HrWellnessRoiItem {
  id: string;
  org_unit_label: string;
  cohort_size: number;
  burnout_risk_index: number;
  projected_nrr_pct: number;
  status: string;
  version: number;
}

export interface F52CycleSyncedPlanItem {
  id: string;
  cycle_phase: string;
  intensity_multiplier: number;
  e2ee_cipher_algo: string;
  status: string;
  version: number;
}

export interface F53HealthspanScoreItem {
  id: string;
  pace_of_aging: number;
  healthspan_score: number;
  peer_reviewed_formula_ref: string;
  wellness_disclaimer: string;
  status: string;
  version: number;
}

export interface F54FhirR4ExportItem {
  id: string;
  target_clinic_label: string;
  export_mode: string;
  resource_count: number;
  fhir_r4_valid: boolean;
  status: string;
  version: number;
}

export interface F55OfflineSqliteSyncItem {
  id: string;
  device_label: string;
  merged_set_count: number;
  lost_sets_count: number;
  status: string;
  version: number;
}

export interface Batch11HealthStatus {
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

export const batch11ProdApi = {
  getHealth: async (): Promise<Batch11HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/hr-wellness-roi/healthz',
      '/api/v2/prod/cycle-synced-training/healthz',
      '/api/v2/prod/healthspan-aging/healthz',
      '/api/v2/prod/fhir-r4-export/healthz',
      '/api/v2/prod/offline-sqlite-sync/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch11HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listHrRoi: () =>
    apiJson<ListResponse<F51HrWellnessRoiItem>>(
      '/api/v2/prod/hr-wellness-roi',
      {
        method: 'GET',
      }
    ),
  createHrRoi: (payload: {
    org_unit_label: string;
    cohort_size: number;
    contains_individual_pii: boolean;
    burnout_risk_index: number;
    projected_nrr_pct: number;
  }) =>
    apiJson<SingleItemResponse<F51HrWellnessRoiItem>>(
      '/api/v2/prod/hr-wellness-roi',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteHrRoi: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/hr-wellness-roi/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listCyclePlans: () =>
    apiJson<ListResponse<F52CycleSyncedPlanItem>>(
      '/api/v2/prod/cycle-synced-training',
      { method: 'GET' }
    ),
  createCyclePlan: (payload: {
    cycle_phase: 'menstrual' | 'follicular' | 'ovulatory' | 'luteal';
    e2ee_cipher_algo: 'AES-256-GCM';
    ciphertext_b64: string;
    iv_b64: string;
    retention_lift_pct: number;
  }) =>
    apiJson<SingleItemResponse<F52CycleSyncedPlanItem>>(
      '/api/v2/prod/cycle-synced-training',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteCyclePlan: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/cycle-synced-training/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listHealthspanScores: () =>
    apiJson<ListResponse<F53HealthspanScoreItem>>(
      '/api/v2/prod/healthspan-aging',
      { method: 'GET' }
    ),
  createHealthspanScore: (payload: {
    vo2max_ml_kg_min: number;
    hrv_ms: number;
    sleep_hours: number;
    strength_index: number;
    peer_reviewed_formula_ref: string;
    monthly_view_rate_pct: number;
  }) =>
    apiJson<SingleItemResponse<F53HealthspanScoreItem>>(
      '/api/v2/prod/healthspan-aging',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteHealthspanScore: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/healthspan-aging/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listFhirExports: () =>
    apiJson<ListResponse<F54FhirR4ExportItem>>('/api/v2/prod/fhir-r4-export', {
      method: 'GET',
    }),
  createFhirExport: (payload: {
    target_clinic_label: string;
    export_mode: 'read_only_export';
    explicit_user_consent: boolean;
    observations: { code: string; value: number; unit: string }[];
  }) =>
    apiJson<SingleItemResponse<F54FhirR4ExportItem>>(
      '/api/v2/prod/fhir-r4-export',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteFhirExport: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/fhir-r4-export/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listOfflineSyncs: () =>
    apiJson<ListResponse<F55OfflineSqliteSyncItem>>(
      '/api/v2/prod/offline-sqlite-sync',
      { method: 'GET' }
    ),
  createOfflineSync: (payload: {
    device_label: string;
    device_cache_encrypted: boolean;
    crdt_merge_strategy: 'set_lww_crdt' | 'or_set_crdt';
    local_set_ids: string[];
    remote_set_ids: string[];
  }) =>
    apiJson<SingleItemResponse<F55OfflineSqliteSyncItem>>(
      '/api/v2/prod/offline-sqlite-sync',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteOfflineSync: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/offline-sqlite-sync/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
