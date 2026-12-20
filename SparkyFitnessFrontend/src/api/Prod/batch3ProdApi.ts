export interface Batch3HealthResponse {
  status: string;
  degraded?: boolean;
  feature?: string;
}

export interface TelemetryWindowRecord {
  id: string;
  service_name: string;
  request_count: number;
  error_count: number;
  anomaly_detected: boolean;
  status: string;
  version: number;
}

export interface McpInvocationRecord {
  id: string;
  tool_name: string;
  approval_status: string;
  status: string;
  version: number;
}

export interface CloudEventOutboxRecord {
  id: string;
  event_type: string;
  dispatch_status: string;
  retry_count: number;
  version: number;
}

export interface SearchCheckpointRecord {
  id: string;
  index_name: string;
  indexed_docs_count: number;
  status: string;
  version: number;
}

export interface CiQualitySnapshotRecord {
  id: string;
  suite_name: string;
  tests_total: number;
  tests_passed: number;
  tests_failed: number;
  status: string;
  version: number;
}

export class Batch3ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'Batch3ApiError';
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
    throw new Batch3ApiError(message, response.status, code);
  }

  return payload as T;
}

function extractItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of [
      'items',
      'windows',
      'invocations',
      'events',
      'checkpoints',
      'snapshots',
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
      'window',
      'invocation',
      'event',
      'checkpoint',
      'snapshot',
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

// R14-F11 Telemetry SLO Windows
const F11_BASE = '/api/v2/telemetry-slo';
export const getF11Health = () =>
  requestJson<Batch3HealthResponse>(`${F11_BASE}/healthz`);
export const listTelemetryWindows = async () =>
  extractItems<TelemetryWindowRecord>(
    await requestJson<unknown>(`${F11_BASE}/windows`)
  );
export const createTelemetryWindow = async (
  input: {
    service_name: string;
    window_start: string;
    window_end: string;
    request_count: number;
    error_count: number;
    p95_latency_ms: number;
  },
  key: string
) =>
  extractItem<TelemetryWindowRecord>(
    await requestJson<unknown>(
      `${F11_BASE}/windows`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateTelemetryWindow = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<TelemetryWindowRecord>(
    await requestJson<unknown>(
      `${F11_BASE}/windows/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteTelemetryWindow = async (id: string) => {
  await requestJson<void>(`${F11_BASE}/windows/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F12 Typed MCP Server & Tool-Schema Contract
const F12_BASE = '/api/v2/mcp-contract';
export const getF12Health = () =>
  requestJson<Batch3HealthResponse>(`${F12_BASE}/healthz`);
export const listMcpInvocations = async () =>
  extractItems<McpInvocationRecord>(
    await requestJson<unknown>(`${F12_BASE}/invocations`)
  );
export const createMcpInvocation = async (
  input: { tool_name: string; capability_scope: string },
  key: string
) =>
  extractItem<McpInvocationRecord>(
    await requestJson<unknown>(
      `${F12_BASE}/invocations`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateMcpInvocation = async (
  id: string,
  input: { approval_status: string; expected_version: number }
) =>
  extractItem<McpInvocationRecord>(
    await requestJson<unknown>(
      `${F12_BASE}/invocations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteMcpInvocation = async (id: string) => {
  await requestJson<void>(`${F12_BASE}/invocations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F13 CloudEvents & Durable Workflow Bridge
const F13_BASE = '/api/v2/cloudevents-outbox';
export const getF13Health = () =>
  requestJson<Batch3HealthResponse>(`${F13_BASE}/healthz`);
export const listOutboxEvents = async () =>
  extractItems<CloudEventOutboxRecord>(
    await requestJson<unknown>(`${F13_BASE}/events`)
  );
export const createOutboxEvent = async (
  input: { event_type: string; event_source: string },
  key: string
) =>
  extractItem<CloudEventOutboxRecord>(
    await requestJson<unknown>(
      `${F13_BASE}/events`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateOutboxEvent = async (
  id: string,
  input: { dispatch_status: string; expected_version: number }
) =>
  extractItem<CloudEventOutboxRecord>(
    await requestJson<unknown>(`${F13_BASE}/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
  );
export const deleteOutboxEvent = async (id: string) => {
  await requestJson<void>(`${F13_BASE}/events/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F14 Hybrid Lexical-Vector Search Adapter
const F14_BASE = '/api/v2/hybrid-search';
export const getF14Health = () =>
  requestJson<Batch3HealthResponse>(`${F14_BASE}/healthz`);
export const listSearchCheckpoints = async () =>
  extractItems<SearchCheckpointRecord>(
    await requestJson<unknown>(`${F14_BASE}/checkpoints`)
  );
export const createSearchCheckpoint = async (
  input: { index_name: string; cursor_token: string },
  key: string
) =>
  extractItem<SearchCheckpointRecord>(
    await requestJson<unknown>(
      `${F14_BASE}/checkpoints`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateSearchCheckpoint = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<SearchCheckpointRecord>(
    await requestJson<unknown>(
      `${F14_BASE}/checkpoints/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteSearchCheckpoint = async (id: string) => {
  await requestJson<void>(`${F14_BASE}/checkpoints/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};

// R14-F15 Automated Contract, Load & Regression CI Suite
const F15_BASE = '/api/v2/ci-quality';
export const getF15Health = () =>
  requestJson<Batch3HealthResponse>(`${F15_BASE}/healthz`);
export const listCiSnapshots = async () =>
  extractItems<CiQualitySnapshotRecord>(
    await requestJson<unknown>(`${F15_BASE}/snapshots`)
  );
export const createCiSnapshot = async (
  input: {
    suite_name: string;
    git_commit_sha: string;
    tests_total: number;
    tests_passed: number;
    tests_failed: number;
  },
  key: string
) =>
  extractItem<CiQualitySnapshotRecord>(
    await requestJson<unknown>(
      `${F15_BASE}/snapshots`,
      { method: 'POST', body: JSON.stringify(input) },
      key
    )
  );
export const updateCiSnapshot = async (
  id: string,
  input: { status: string; expected_version: number }
) =>
  extractItem<CiQualitySnapshotRecord>(
    await requestJson<unknown>(
      `${F15_BASE}/snapshots/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    )
  );
export const deleteCiSnapshot = async (id: string) => {
  await requestJson<void>(`${F15_BASE}/snapshots/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};
