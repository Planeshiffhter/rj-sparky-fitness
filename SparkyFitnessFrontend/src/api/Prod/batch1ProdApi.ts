import {
  barcodeAlternativesResponseSchema,
  foodPhotoEstimateResponseSchema,
} from '@workspace/shared';
export interface ProdHealthResponse {
  status: string;
  degraded?: boolean;
  feature?: string;
}

export interface NutritionLogRecord {
  id: string;
  meal_name: string;
  barcode?: string | null;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  version: number;
  created_at?: string;
}

export interface WorkoutPlanRecord {
  id: string;
  plan_name: string;
  progression_pct: number;
  status: string;
  version: number;
  created_at?: string;
}

export interface WearableSyncJobRecord {
  id: string;
  provider: string;
  sync_cursor: string;
  device_id: string;
  webhook_verified: boolean;
  status: string;
  records_ingested?: number;
  version: number;
  created_at?: string;
}

export interface BiometricReadinessRecord {
  id: string;
  recorded_date: string;
  hrv_ms: number;
  resting_hr_bpm: number;
  device_id: string;
  sleep_hours: number;
  readiness_score: number | null;
  missing_reason: 'baseline' | 'recent' | null;
  readiness_band: string;
  version: number;
}

export interface CoachPortalRecord {
  id: string;
  portal_name: string;
  coach_actor_id: string;
  can_share: boolean;
  shared_scope: string | null;
  scopes: string[];
  status: string;
  version: number;
}

export class Batch1ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'Batch1ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  idempotencyKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const response = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      ...headers,
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errObj =
      payload && typeof payload === 'object'
        ? (payload as Record<string, unknown>)
        : {};
    const message =
      typeof errObj['message'] === 'string'
        ? errObj['message']
        : typeof errObj['error'] === 'string'
          ? errObj['error']
          : `Request failed with status ${String(response.status)}`;
    const code =
      typeof errObj['code'] === 'string' ? errObj['code'] : 'HTTP_ERROR';
    throw new Batch1ApiError(message, response.status, code);
  }

  return payload as T;
}

function extractItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) {
    return payload as T[];
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'items',
      'logs',
      'plans',
      'jobs',
      'records',
      'portals',
      'data',
    ]) {
      if (Array.isArray(obj[key])) {
        return obj[key] as T[];
      }
    }
  }
  return [];
}

function extractItem<T>(payload: unknown): T {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'item',
      'log',
      'plan',
      'job',
      'record',
      'portal',
      'data',
    ]) {
      if (
        obj[key] &&
        typeof obj[key] === 'object' &&
        !Array.isArray(obj[key])
      ) {
        return obj[key] as T;
      }
    }
  }
  return payload as T;
}

// R14-F01: AI Macro & Barcode Nutrition Logger
export async function estimateMealPhoto(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size === 0 ||
    file.size > 6 * 1024 * 1024
  )
    throw new Error('Invalid meal photo');
  const image = await new Promise<string>((resolve, reject) => {
    const input = new FileReader();
    input.onload = () => {
      const data = String(input.result).split(',')[1];
      if (data) resolve(data);
      else reject(new Error('Empty image'));
    };
    input.onerror = input.onabort = () =>
      reject(new Error('Image read failed'));
    input.readAsDataURL(file);
  });
  const result = foodPhotoEstimateResponseSchema.parse(
    await requestJson<unknown>('/api/foods/estimate-food-photo', {
      method: 'POST',
      body: JSON.stringify({ image, mime_type: file.type }),
    })
  );
  const { totals } = result;
  if (
    !result.items.length ||
    !result.meal_summary.trim() ||
    [totals.calories_kcal, totals.protein_g, totals.carbs_g, totals.fat_g].some(
      (x) => x < 0
    )
  )
    throw new Error('No reviewable estimate');
  return result;
}
export async function lookupMealBarcode(code: string) {
  const payload = await requestJson<unknown>(
    '/api/v2/foods/barcode/' + encodeURIComponent(code) + '/alternatives'
  );
  const parsed = barcodeAlternativesResponseSchema.parse(payload);
  const candidate = parsed.results.find(
    (item) =>
      item.status === 'found' &&
      item.food &&
      (!item.food.barcode ||
        item.food.barcode.replace(/^0(?=\d{12}$)/, '') ===
          code.replace(/^0(?=\d{12}$)/, ''))
  );
  return candidate?.food ?? null;
}
const F01_BASE = '/api/v2/nutrition-logger';

export async function getNutritionHealth(): Promise<ProdHealthResponse> {
  return requestJson<ProdHealthResponse>(`${F01_BASE}/healthz`, {
    method: 'GET',
  });
}

export async function listNutritionLogs(): Promise<NutritionLogRecord[]> {
  const data = await requestJson<unknown>(`${F01_BASE}/logs`, {
    method: 'GET',
  });
  return extractItems<NutritionLogRecord>(data);
}

export async function createNutritionLog(
  input: {
    meal_name: string;
    barcode?: string;
    diary?: { day: string; meal: string };
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
  },
  idempotencyKey: string
): Promise<NutritionLogRecord> {
  const data = await requestJson<unknown>(
    `${F01_BASE}/logs`,
    { method: 'POST', body: JSON.stringify(input) },
    idempotencyKey
  );
  return extractItem<NutritionLogRecord>(data);
}

export async function updateNutritionLog(
  id: string,
  input: { meal_name?: string; calories?: number; expected_version: number }
): Promise<NutritionLogRecord> {
  const data = await requestJson<unknown>(
    `${F01_BASE}/logs/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return extractItem<NutritionLogRecord>(data);
}

export async function deleteNutritionLog(id: string): Promise<void> {
  await requestJson<void>(`${F01_BASE}/logs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// R14-F02: Progressive Overload Workout Planner
const F02_BASE = '/api/v2/workout-planner';

export const findExercises = (q: string) =>
  requestJson<{ items: { id: string; name: string }[] }>(
    F02_BASE + '/library?q=' + encodeURIComponent(q)
  );
export const reviewLoad = (id: string) =>
  requestJson<{
    review: string;
    items: {
      exercise_name: string;
      next_weight_kg: number;
      base_weight_kg: number;
      version: number;
    }[];
  }>(F02_BASE + '/plans/' + encodeURIComponent(id) + '/progression');
export async function applyReviewedLoad(
  id: string,
  expected_version: number,
  review: string
) {
  const { plan } = await requestJson<{ plan: WorkoutPlanRecord }>(
    F02_BASE + '/plans/' + encodeURIComponent(id) + '/progression',
    { method: 'POST', body: JSON.stringify({ expected_version, review }) }
  );
  return plan;
}
export async function getWorkoutPlannerHealth(): Promise<ProdHealthResponse> {
  return requestJson<ProdHealthResponse>(`${F02_BASE}/healthz`, {
    method: 'GET',
  });
}

export async function listWorkoutPlans(): Promise<WorkoutPlanRecord[]> {
  const data = await requestJson<unknown>(`${F02_BASE}/plans`, {
    method: 'GET',
  });
  return extractItems<WorkoutPlanRecord>(data);
}

export async function createWorkoutPlan(
  input: {
    plan_name: string;
    progression_pct: number;
    exercises: {
      exercise_key: string;
      exercise_name: string;
      target_sets: number;
      target_reps: number;
      base_weight_kg: number;
    }[];
  },
  idempotencyKey: string
): Promise<WorkoutPlanRecord> {
  const data = await requestJson<unknown>(
    `${F02_BASE}/plans`,
    { method: 'POST', body: JSON.stringify(input) },
    idempotencyKey
  );
  return extractItem<WorkoutPlanRecord>(data);
}

export async function updateWorkoutPlan(
  id: string,
  input: { plan_name?: string; status?: string; expected_version: number }
): Promise<WorkoutPlanRecord> {
  const data = await requestJson<unknown>(
    `${F02_BASE}/plans/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return extractItem<WorkoutPlanRecord>(data);
}

export async function deleteWorkoutPlan(id: string): Promise<void> {
  await requestJson<void>(`${F02_BASE}/plans/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// R14-F03: Apple Health / Garmin / Wearable Sync
const F03_BASE = '/api/v2/wearable-sync';

export async function getWearableSyncHealth(): Promise<ProdHealthResponse> {
  return requestJson<ProdHealthResponse>(`${F03_BASE}/healthz`, {
    method: 'GET',
  });
}

export async function listWearableJobs(): Promise<WearableSyncJobRecord[]> {
  const data = await requestJson<unknown>(`${F03_BASE}/jobs`, {
    method: 'GET',
  });
  return extractItems<WearableSyncJobRecord>(data);
}

export function disconnectWearable(provider: string, device_id: string) {
  return requestJson<void>(F03_BASE + '/devices/disconnect', {
    method: 'POST',
    body: JSON.stringify({ provider, device_id }),
  });
}
export async function deleteWearableJob(id: string): Promise<void> {
  await requestJson<void>(`${F03_BASE}/jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// R14-F04: Biometric Recovery & Sleep Readiness
const F04_BASE = '/api/v2/biometric-readiness';

export async function getBiometricReadinessHealth(): Promise<ProdHealthResponse> {
  return requestJson<ProdHealthResponse>(`${F04_BASE}/healthz`, {
    method: 'GET',
  });
}

export function loadSleepSample(query: {
  day: string;
  device_id: string;
  zone: string;
  provider: string;
}) {
  return requestJson<{ sleep_hours: number; observed_at: string }>(
    F04_BASE + '/sleep-sample?' + new URLSearchParams(query).toString()
  );
}
export async function listBiometricReadiness(): Promise<
  BiometricReadinessRecord[]
> {
  const data = await requestJson<unknown>(`${F04_BASE}/scores`, {
    method: 'GET',
  });
  return extractItems<BiometricReadinessRecord>(data);
}

export async function createBiometricReadiness(
  input: {
    recorded_date: string;
    hrv_ms: number;
    resting_hr_bpm: number;
    sleep_hours: number;
    device_id: string;
  },
  idempotencyKey: string
): Promise<BiometricReadinessRecord> {
  const data = await requestJson<unknown>(
    `${F04_BASE}/scores`,
    { method: 'POST', body: JSON.stringify(input) },
    idempotencyKey
  );
  return extractItem<BiometricReadinessRecord>(data);
}

export async function updateBiometricReadiness(
  id: string,
  input: {
    hrv_ms?: number;
    sleep_hours?: number;
    resting_hr_bpm?: number;
    expected_version: number;
  }
): Promise<BiometricReadinessRecord> {
  const data = await requestJson<unknown>(
    `${F04_BASE}/scores/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return extractItem<BiometricReadinessRecord>(data);
}

export async function deleteBiometricReadiness(id: string): Promise<void> {
  await requestJson<void>(`${F04_BASE}/scores/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// R14-F05: Coach-Client Training Portals
const F05_BASE = '/api/v2/coach-portals';

export async function getCoachPortalsHealth(): Promise<ProdHealthResponse> {
  return requestJson<ProdHealthResponse>(`${F05_BASE}/healthz`, {
    method: 'GET',
  });
}

export async function listCoachPortals(): Promise<CoachPortalRecord[]> {
  const data = await requestJson<unknown>(`${F05_BASE}/portals`, {
    method: 'GET',
  });
  return extractItems<CoachPortalRecord>(data);
}

export async function sharePortalWeek(
  portal: CoachPortalRecord,
  scope: string | null
) {
  const result = await requestJson<{ portal: CoachPortalRecord }>(
    F05_BASE + '/portals/' + encodeURIComponent(portal.id) + '/share',
    {
      method: 'POST',
      body: JSON.stringify({ scope, expected_version: portal.version }),
    }
  );
  return result.portal;
}
export function readPortalWeek(id: string, scope: string) {
  return requestJson<{
    report: { entries: number; as_of: string; scope: string; version: number };
  }>(
    F05_BASE +
      '/portals/' +
      encodeURIComponent(id) +
      '/share?scope=' +
      encodeURIComponent(scope)
  );
}
export async function createCoachPortal(
  input: {
    portal_name: string;
    client_email: string;
    coach_notes: string;
    scopes: string[];
  },
  idempotencyKey: string
): Promise<CoachPortalRecord> {
  const data = await requestJson<unknown>(
    `${F05_BASE}/portals`,
    { method: 'POST', body: JSON.stringify(input) },
    idempotencyKey
  );
  return extractItem<CoachPortalRecord>(data);
}

export async function updateCoachPortal(
  id: string,
  input: { portal_name?: string; status?: string; expected_version: number }
): Promise<CoachPortalRecord> {
  const data = await requestJson<unknown>(
    `${F05_BASE}/portals/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
  return extractItem<CoachPortalRecord>(data);
}

export async function deleteCoachPortal(id: string): Promise<void> {
  await requestJson<void>(`${F05_BASE}/portals/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
