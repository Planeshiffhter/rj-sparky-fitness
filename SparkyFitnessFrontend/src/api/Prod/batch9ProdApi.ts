export interface F41KalmanTdeeItem {
  id: string;
  window_days: number;
  observed_weight_kg: number;
  estimated_tdee_kcal: number;
  kalman_error_kcal: number;
  status: string;
  version: number;
}

export interface F42WearableSyncItem {
  id: string;
  provider: string;
  records_ingested: number;
  sync_uptime_bps: number;
  status: string;
  version: number;
}

export interface F43ReadinessScoreItem {
  id: string;
  device_class: string;
  readiness_score: number;
  strain_score: number;
  wellness_disclaimer: string;
  status: string;
  version: number;
}

export interface F44BarcodeScanItem {
  id: string;
  barcode_gtin: string;
  product_name: string;
  calories_kcal: number;
  scan_latency_ms: number;
  status: string;
  version: number;
}

export interface F45MultimodalMealItem {
  id: string;
  input_modality: string;
  locale_code: string;
  estimated_grams: number;
  estimated_kcal: number;
  log_latency_ms: number;
  status: string;
  version: number;
}

export interface Batch9HealthStatus {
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

export const batch9ProdApi = {
  getHealth: async (): Promise<Batch9HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/kalman-tdee/healthz',
      '/api/v2/prod/wearable-hub/healthz',
      '/api/v2/prod/readiness-strain/healthz',
      '/api/v2/prod/barcode-ocr/healthz',
      '/api/v2/prod/multimodal-meal/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch9HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listTdeeEstimates: () =>
    apiJson<ListResponse<F41KalmanTdeeItem>>(
      '/api/v2/prod/kalman-tdee/estimates',
      { method: 'GET' }
    ),
  createTdeeEstimate: (payload: {
    observed_weight_kg: number;
    avg_intake_kcal: number;
    prior_tdee_kcal: number;
  }) =>
    apiJson<SingleItemResponse<F41KalmanTdeeItem>>(
      '/api/v2/prod/kalman-tdee/estimates',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteTdeeEstimate: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/kalman-tdee/estimates/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listWearableSyncs: () =>
    apiJson<ListResponse<F42WearableSyncItem>>(
      '/api/v2/prod/wearable-hub/syncs',
      { method: 'GET' }
    ),
  createWearableSync: (payload: {
    provider: 'garmin' | 'oura' | 'whoop' | 'apple_health' | 'fitbit';
    oauth_token: string;
    records_ingested: number;
    sync_uptime_bps: number;
  }) =>
    apiJson<SingleItemResponse<F42WearableSyncItem>>(
      '/api/v2/prod/wearable-hub/syncs',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteWearableSync: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/wearable-hub/syncs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listReadinessScores: () =>
    apiJson<ListResponse<F43ReadinessScoreItem>>(
      '/api/v2/prod/readiness-strain/scores',
      { method: 'GET' }
    ),
  createReadinessScore: (payload: {
    device_class: 'ring' | 'watch' | 'strap' | 'phone';
    hrv_ms: number;
    rhr_bpm: number;
    sleep_hours: number;
  }) =>
    apiJson<SingleItemResponse<F43ReadinessScoreItem>>(
      '/api/v2/prod/readiness-strain/scores',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteReadinessScore: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/readiness-strain/scores/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listBarcodeScans: () =>
    apiJson<ListResponse<F44BarcodeScanItem>>(
      '/api/v2/prod/barcode-ocr/scans',
      { method: 'GET' }
    ),
  createBarcodeScan: (payload: {
    barcode_gtin: string;
    product_name: string;
    calories_kcal: number;
    protein_g: number;
    scan_latency_ms: number;
  }) =>
    apiJson<SingleItemResponse<F44BarcodeScanItem>>(
      '/api/v2/prod/barcode-ocr/scans',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteBarcodeScan: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/barcode-ocr/scans/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listMultimodalMeals: () =>
    apiJson<ListResponse<F45MultimodalMealItem>>(
      '/api/v2/prod/multimodal-meal/meals',
      { method: 'GET' }
    ),
  createMultimodalMeal: (payload: {
    input_modality: 'plate_photo' | 'voice_r10' | 'hybrid';
    locale_code: string;
    estimated_grams: number;
    estimated_kcal: number;
    log_latency_ms: number;
    ephemeral_media_purged: boolean;
    media_ref: string;
  }) =>
    apiJson<SingleItemResponse<F45MultimodalMealItem>>(
      '/api/v2/prod/multimodal-meal/meals',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteMultimodalMeal: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/multimodal-meal/meals/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
