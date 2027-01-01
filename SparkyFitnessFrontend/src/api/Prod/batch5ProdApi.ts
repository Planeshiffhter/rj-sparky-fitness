export interface F21BenchmarkItem {
  id: string;
  route_key: string;
  singleflight_key: string;
  baseline_p95_ms: number;
  observed_p95_ms: number;
  cache_ttl_sec: number;
  status: string;
  version: number;
}

export interface F22CrdtSnapshotItem {
  id: string;
  document_key: string;
  active_editors_count: number;
  propagation_p95_ms: number;
  status: string;
  version: number;
}

export interface F23ReportScheduleItem {
  id: string;
  dashboard_slug: string;
  cron_expression: string;
  embed_token_jti: string;
  render_p95_ms: number;
  status: string;
  version: number;
}

export interface F24ExportJobItem {
  id: string;
  template_id: string;
  pdfa_profile: string;
  artifact_sha256: string;
  render_p95_ms: number;
  status: string;
  version: number;
}

export interface F25ExperimentAssignmentItem {
  id: string;
  flag_key: string;
  subject_key: string;
  rollout_percentage: number;
  bucket_value: number;
  assigned_variant: string;
  status: string;
  version: number;
}

export interface Batch5HealthStatus {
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

export const batch5ProdApi = {
  getHealth: async (): Promise<Batch5HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/edge-caching/healthz',
      '/api/v2/prod/crdt-coediting/healthz',
      '/api/v2/prod/embedded-analytics/healthz',
      '/api/v2/prod/pdf-report-export/healthz',
      '/api/v2/prod/feature-flags/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch5HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listBenchmarks: () =>
    apiJson<ListResponse<F21BenchmarkItem>>(
      '/api/v2/prod/edge-caching/benchmarks',
      { method: 'GET' }
    ),
  createBenchmark: (payload: {
    route_key: string;
    singleflight_key: string;
    baseline_p95_ms: number;
    observed_p95_ms: number;
  }) =>
    apiJson<SingleItemResponse<F21BenchmarkItem>>(
      '/api/v2/prod/edge-caching/benchmarks',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteBenchmark: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/edge-caching/benchmarks/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listSnapshots: () =>
    apiJson<ListResponse<F22CrdtSnapshotItem>>(
      '/api/v2/prod/crdt-coediting/snapshots',
      { method: 'GET' }
    ),
  createSnapshot: (payload: {
    document_key: string;
    delta_payload_b64: string;
    active_editors_count: number;
    propagation_p95_ms: number;
  }) =>
    apiJson<SingleItemResponse<F22CrdtSnapshotItem>>(
      '/api/v2/prod/crdt-coediting/snapshots',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteSnapshot: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/crdt-coediting/snapshots/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listSchedules: () =>
    apiJson<ListResponse<F23ReportScheduleItem>>(
      '/api/v2/prod/embedded-analytics/schedules',
      { method: 'GET' }
    ),
  createSchedule: (payload: {
    dashboard_slug: string;
    cron_expression: string;
    render_p95_ms: number;
  }) =>
    apiJson<SingleItemResponse<F23ReportScheduleItem>>(
      '/api/v2/prod/embedded-analytics/schedules',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteSchedule: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/embedded-analytics/schedules/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listExportJobs: () =>
    apiJson<ListResponse<F24ExportJobItem>>(
      '/api/v2/prod/pdf-report-export/jobs',
      { method: 'GET' }
    ),
  createExportJob: (payload: {
    template_id: string;
    pdfa_profile: string;
    render_p95_ms: number;
  }) =>
    apiJson<SingleItemResponse<F24ExportJobItem>>(
      '/api/v2/prod/pdf-report-export/jobs',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteExportJob: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/pdf-report-export/jobs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listAssignments: () =>
    apiJson<ListResponse<F25ExperimentAssignmentItem>>(
      '/api/v2/prod/feature-flags/assignments',
      { method: 'GET' }
    ),
  createAssignment: (payload: {
    flag_key: string;
    subject_key: string;
    rollout_percentage: number;
  }) =>
    apiJson<SingleItemResponse<F25ExperimentAssignmentItem>>(
      '/api/v2/prod/feature-flags/assignments',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteAssignment: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/feature-flags/assignments/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
