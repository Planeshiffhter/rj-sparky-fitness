export interface Batch2HealthResponse {
  status: string;
  degraded?: boolean;
  feature?: string;
}

export interface HabitStreakRecord {
  id: string;
  habit_name: string;
  current_streak: number;
  timezone: string;
  today: string;
  days: string[];
  longest_streak: number;
  coaching_prompt: string;
  rrf_score: number;
  status: string;
  version: number;
}

export interface OfflineWorkoutSyncRecord {
  id: string;
  device_id: string;
  workout_title: string;
  sync_status: string;
  version: number;
}

export interface ZkHealthVaultRecord {
  id: string;
  vault_label: string;
  capability_scope: string;
  key_version: number;
  status: string;
  version: number;
}

export interface RebacPolicyRecord {
  id: string;
  object_type: string;
  object_id: string;
  relation: string;
  subject_id: string;
  effect: string;
  status: string;
  version: number;
}

export interface AiRoutingTraceRecord {
  id: string;
  task_type: string;
  selected_model: string;
  dlp_redactions_count: number;
  status: string;
  version: number;
}

export class Batch2ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'Batch2ApiError';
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
    const nested =
      errObj['error'] && typeof errObj['error'] === 'object'
        ? (errObj['error'] as Record<string, unknown>)
        : errObj;
    const message =
      typeof nested['message'] === 'string'
        ? nested['message']
        : `Request failed with status ${String(response.status)}`;
    const code =
      typeof nested['code'] === 'string' ? nested['code'] : 'HTTP_ERROR';
    throw new Batch2ApiError(message, response.status, code);
  }

  return payload as T;
}

function extractItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'items',
      'streaks',
      'jobs',
      'entries',
      'policies',
      'traces',
      'data',
    ]) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
  }
  return [];
}

function extractItem<T>(payload: unknown): T {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'item',
      'streak',
      'job',
      'entry',
      'policy',
      'trace',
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

// R14-F06 Habit Streaks & Adaptive Coaching
const F06_BASE = '/api/v2/habit-streaks';
export const getF06Health = () =>
  requestJson<Batch2HealthResponse>(`${F06_BASE}/healthz`);
export const listHabitStreaks = async () =>
  extractItems<HabitStreakRecord>(
    await requestJson<unknown>(`${F06_BASE}/streaks`)
  );
export const createHabitStreak = async (
  input: { habit_name: string; timezone: string },
  key: string
) =>
  extractItem<HabitStreakRecord>(
    await requestJson<unknown>(
      `${F06_BASE}/streaks`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateHabitStreak = async (
  id: string,
  input: {
    check_in?: string;
    undo?: boolean;
    status?: string;
    expected_version: number;
  }
) =>
  extractItem<HabitStreakRecord>(
    await requestJson<unknown>(
      `${F06_BASE}/streaks/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteHabitStreak = async (id: string) => {
  await requestJson<void>(`${F06_BASE}/streaks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F07 Offline-First Mobile Workout Mode
const F07_BASE = '/api/v2/offline-workouts';
export const getF07Health = () =>
  requestJson<Batch2HealthResponse>(`${F07_BASE}/healthz`);
export const listOfflineWorkouts = async () =>
  extractItems<OfflineWorkoutSyncRecord>(
    await requestJson<unknown>(`${F07_BASE}/sync-jobs`)
  );
export const createOfflineWorkout = async (
  input: {
    device_id: string;
    workout_title: string;
    offline_recorded_at: string;
  },
  key: string
) =>
  extractItem<OfflineWorkoutSyncRecord>(
    await requestJson<unknown>(
      `${F07_BASE}/sync-jobs`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateOfflineWorkout = async (
  id: string,
  input: { sync_status: string; expected_version: number }
) =>
  extractItem<OfflineWorkoutSyncRecord>(
    await requestJson<unknown>(
      `${F07_BASE}/sync-jobs/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteOfflineWorkout = async (id: string) => {
  await requestJson<void>(`${F07_BASE}/sync-jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F08 Zero-Knowledge Private Health Vault
const F08_BASE = '/api/v2/zk-health-vault';
export const getF08Health = () =>
  requestJson<Batch2HealthResponse>(`${F08_BASE}/healthz`);
export const listVaultEntries = async () =>
  extractItems<ZkHealthVaultRecord>(
    await requestJson<unknown>(`${F08_BASE}/entries`)
  );
export const createVaultEntry = async (
  input: { vault_label: string; secret_payload: string },
  key: string
) =>
  extractItem<ZkHealthVaultRecord>(
    await requestJson<unknown>(
      `${F08_BASE}/entries`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateVaultEntry = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<ZkHealthVaultRecord>(
    await requestJson<unknown>(
      `${F08_BASE}/entries/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteVaultEntry = async (id: string) => {
  await requestJson<void>(`${F08_BASE}/entries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F09 R22 Authzed ReBAC & Tenant Isolation
const F09_BASE = '/api/v2/rebac-isolation';
export const getF09Health = () =>
  requestJson<Batch2HealthResponse>(`${F09_BASE}/healthz`);
export const listRebacPolicies = async () =>
  extractItems<RebacPolicyRecord>(
    await requestJson<unknown>(`${F09_BASE}/policies`)
  );
export const checkRebacPolicy = (
  input: Pick<
    RebacPolicyRecord,
    'object_type' | 'object_id' | 'relation' | 'subject_id'
  >
) =>
  requestJson<{
    allowed: boolean;
    decision: 'allow' | 'deny' | 'default_deny';
  }>(F09_BASE + '/check', { method: 'POST', body: JSON.stringify(input) });
export const createRebacPolicy = async (
  input: {
    object_type: string;
    object_id: string;
    relation: string;
    subject_id: string;
    effect: 'allow' | 'deny';
  },
  key: string
) =>
  extractItem<RebacPolicyRecord>(
    await requestJson<unknown>(
      `${F09_BASE}/policies`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateRebacPolicy = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<RebacPolicyRecord>(
    await requestJson<unknown>(
      `${F09_BASE}/policies/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteRebacPolicy = async (id: string) => {
  await requestJson<void>(`${F09_BASE}/policies/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F10 R38 Unified AI Router & DLP Guardrails
const F10_BASE = '/api/v2/ai-router-dlp';
export const getF10Health = () =>
  requestJson<Batch2HealthResponse>(`${F10_BASE}/healthz`);
export const listAiRoutingTraces = async () =>
  extractItems<AiRoutingTraceRecord>(
    await requestJson<unknown>(`${F10_BASE}/traces`)
  );
export const createAiRoutingTrace = async (
  input: { task_type: string; prompt_text: string; latency_budget_ms: number },
  key: string
) =>
  extractItem<AiRoutingTraceRecord>(
    await requestJson<unknown>(
      `${F10_BASE}/traces`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateAiRoutingTrace = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<AiRoutingTraceRecord>(
    await requestJson<unknown>(`${F10_BASE}/traces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
  );
export const deleteAiRoutingTrace = async (id: string) => {
  await requestJson<void>(`${F10_BASE}/traces/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};
