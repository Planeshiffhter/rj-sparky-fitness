export interface Batch4HealthResponse {
  status: string;
  degraded?: boolean;
  feature?: string;
}

export interface ApiKeyGrantRecord {
  id: string;
  sdk_target: string;
  grant_name: string;
  status: string;
  version: number;
}

export interface StoragePartitionRecord {
  id: string;
  table_name: string;
  partition_key: string;
  retention_days: number;
  status: string;
  version: number;
}

export interface E2eeAuditLedgerRecord {
  id: string;
  vault_resource_id: string;
  action_type: string;
  status: string;
  version: number;
}

export interface OnboardingSessionRecord {
  id: string;
  source_platform: string;
  template_slug: string;
  current_step: string;
  status: string;
  version: number;
}

export interface BillingEntitlementRecord {
  id: string;
  plan_tier: string;
  metric_name: string;
  quota_limit: number;
  usage_consumed: number;
  status: string;
  version: number;
}

export class Batch4ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'Batch4ApiError';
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
    throw new Batch4ApiError(message, response.status, code);
  }

  return payload as T;
}

function extractItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'items',
      'grants',
      'partitions',
      'entries',
      'sessions',
      'entitlements',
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
      'grant',
      'partition',
      'entry',
      'session',
      'entitlement',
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

// R14-F16 Frozen v1.0 OpenAPI/gRPC & Typed Client SDKs
const F16_BASE = '/api/v2/sdk-grants';
export const getF16Health = () =>
  requestJson<Batch4HealthResponse>(`${F16_BASE}/healthz`);
export const listApiKeyGrants = async () =>
  extractItems<ApiKeyGrantRecord>(
    await requestJson<unknown>(`${F16_BASE}/grants`)
  );
export const createApiKeyGrant = async (
  input: { sdk_target: string; grant_name: string; scopes: string[] },
  key: string
) =>
  extractItem<ApiKeyGrantRecord>(
    await requestJson<unknown>(
      `${F16_BASE}/grants`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateApiKeyGrant = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<ApiKeyGrantRecord>(
    await requestJson<unknown>(`${F16_BASE}/grants/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
  );
export const deleteApiKeyGrant = async (id: string) => {
  await requestJson<void>(`${F16_BASE}/grants/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F17 Postgres/Object-Store Partitioning & Backup
const F17_BASE = '/api/v2/storage-partitions';
export const getF17Health = () =>
  requestJson<Batch4HealthResponse>(`${F17_BASE}/healthz`);
export const listStoragePartitions = async () =>
  extractItems<StoragePartitionRecord>(
    await requestJson<unknown>(`${F17_BASE}/partitions`)
  );
export const createStoragePartition = async (
  input: { table_name: string; partition_key: string; retention_days: number },
  key: string
) =>
  extractItem<StoragePartitionRecord>(
    await requestJson<unknown>(
      `${F17_BASE}/partitions`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateStoragePartition = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<StoragePartitionRecord>(
    await requestJson<unknown>(
      `${F17_BASE}/partitions/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteStoragePartition = async (id: string) => {
  await requestJson<void>(`${F17_BASE}/partitions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F18 R08 Zero-Knowledge E2EE Sensitive Vault Mode
const F18_BASE = '/api/v2/e2ee-audit-ledger';
export const getF18Health = () =>
  requestJson<Batch4HealthResponse>(`${F18_BASE}/healthz`);
export const listE2eeAuditEntries = async () =>
  extractItems<E2eeAuditLedgerRecord>(
    await requestJson<unknown>(`${F18_BASE}/entries`)
  );
export const createE2eeAuditEntry = async (
  input: {
    vault_resource_id: string;
    action_type: string;
    secret_payload: string;
  },
  key: string
) =>
  extractItem<E2eeAuditLedgerRecord>(
    await requestJson<unknown>(
      `${F18_BASE}/entries`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateE2eeAuditEntry = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<E2eeAuditLedgerRecord>(
    await requestJson<unknown>(
      `${F18_BASE}/entries/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteE2eeAuditEntry = async (id: string) => {
  await requestJson<void>(`${F18_BASE}/entries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F19 Zero-Friction Importer & Interactive Templates
const F19_BASE = '/api/v2/onboarding-importer';
export const getF19Health = () =>
  requestJson<Batch4HealthResponse>(`${F19_BASE}/healthz`);
export const listOnboardingSessions = async () =>
  extractItems<OnboardingSessionRecord>(
    await requestJson<unknown>(`${F19_BASE}/sessions`)
  );
export const createOnboardingSession = async (
  input: { source_platform: string; template_slug: string },
  key: string
) =>
  extractItem<OnboardingSessionRecord>(
    await requestJson<unknown>(
      `${F19_BASE}/sessions`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateOnboardingSession = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<OnboardingSessionRecord>(
    await requestJson<unknown>(
      `${F19_BASE}/sessions/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteOnboardingSession = async (id: string) => {
  await requestJson<void>(`${F19_BASE}/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F20 Stripe/Usage Metering & Self-Serve Billing
const F20_BASE = '/api/v2/billing-metering';
export const getF20Health = () =>
  requestJson<Batch4HealthResponse>(`${F20_BASE}/healthz`);
export const listBillingEntitlements = async () =>
  extractItems<BillingEntitlementRecord>(
    await requestJson<unknown>(`${F20_BASE}/entitlements`)
  );
export const createBillingEntitlement = async (
  input: {
    plan_tier: string;
    metric_name: string;
    quota_limit: number;
    usage_consumed: number;
  },
  key: string
) =>
  extractItem<BillingEntitlementRecord>(
    await requestJson<unknown>(
      `${F20_BASE}/entitlements`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateBillingEntitlement = async (
  id: string,
  input: { usage_consumed: number; expected_version: number }
) =>
  extractItem<BillingEntitlementRecord>(
    await requestJson<unknown>(
      `${F20_BASE}/entitlements/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteBillingEntitlement = async (id: string) => {
  await requestJson<void>(
    `${F20_BASE}/entitlements/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
};
