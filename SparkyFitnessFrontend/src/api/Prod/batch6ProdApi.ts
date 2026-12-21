export interface F26DeliveryItem {
  id: string;
  direction: string;
  mta_sts_policy: string;
  enqueue_latency_ms: number;
  status: string;
  version: number;
}

export interface F27ScimSyncItem {
  id: string;
  idp_protocol: string;
  scim_group_external_id: string;
  propagation_ms: number;
  status: string;
  version: number;
}

export interface F28GraphEntityItem {
  id: string;
  entity_key: string;
  entity_type: string;
  query_p95_ms: number;
  status: string;
  version: number;
}

export interface F29VoiceSessionItem {
  id: string;
  locale_code: string;
  codec: string;
  vad_confidence: number;
  ttfa_ms: number;
  status: string;
  version: number;
}

export interface F30OcrJobItem {
  id: string;
  ocr_engine: string;
  confidence_score: number;
  page_count: number;
  ms_per_page: number;
  status: string;
  version: number;
}

export interface Batch6HealthStatus {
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

export const batch6ProdApi = {
  getHealth: async (): Promise<Batch6HealthStatus[]> => {
    const endpoints = [
      '/api/v2/prod/email-edge/healthz',
      '/api/v2/prod/enterprise-scim/healthz',
      '/api/v2/prod/lightrag-graph/healthz',
      '/api/v2/prod/voice-multimodal/healthz',
      '/api/v2/prod/neural-ocr/healthz',
    ];
    return Promise.all(
      endpoints.map((ep) => apiJson<Batch6HealthStatus>(ep, { method: 'GET' }))
    );
  },

  listDeliveries: () =>
    apiJson<ListResponse<F26DeliveryItem>>(
      '/api/v2/prod/email-edge/deliveries',
      {
        method: 'GET',
      }
    ),
  createDelivery: (payload: {
    direction: 'outbound' | 'inbound';
    recipient_address: string;
    mta_sts_policy: 'enforce' | 'testing' | 'none';
    enqueue_latency_ms: number;
  }) =>
    apiJson<SingleItemResponse<F26DeliveryItem>>(
      '/api/v2/prod/email-edge/deliveries',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteDelivery: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/email-edge/deliveries/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listScimSyncs: () =>
    apiJson<ListResponse<F27ScimSyncItem>>(
      '/api/v2/prod/enterprise-scim/syncs',
      {
        method: 'GET',
      }
    ),
  createScimSync: (payload: {
    idp_protocol: 'saml' | 'oidc';
    scim_group_external_id: string;
    propagation_ms: number;
  }) =>
    apiJson<SingleItemResponse<F27ScimSyncItem>>(
      '/api/v2/prod/enterprise-scim/syncs',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteScimSync: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/enterprise-scim/syncs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listGraphEntities: () =>
    apiJson<ListResponse<F28GraphEntityItem>>(
      '/api/v2/prod/lightrag-graph/entities',
      { method: 'GET' }
    ),
  createGraphEntity: (payload: {
    entity_key: string;
    entity_type: string;
    query_p95_ms: number;
  }) =>
    apiJson<SingleItemResponse<F28GraphEntityItem>>(
      '/api/v2/prod/lightrag-graph/entities',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteGraphEntity: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/lightrag-graph/entities/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listVoiceSessions: () =>
    apiJson<ListResponse<F29VoiceSessionItem>>(
      '/api/v2/prod/voice-multimodal/sessions',
      { method: 'GET' }
    ),
  createVoiceSession: (payload: {
    locale_code: string;
    codec: 'opus' | 'pcm16';
    vad_confidence: number;
    ttfa_ms: number;
  }) =>
    apiJson<SingleItemResponse<F29VoiceSessionItem>>(
      '/api/v2/prod/voice-multimodal/sessions',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deleteVoiceSession: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/voice-multimodal/sessions/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listOcrJobs: () =>
    apiJson<ListResponse<F30OcrJobItem>>('/api/v2/prod/neural-ocr/jobs', {
      method: 'GET',
    }),
  createOcrJob: (payload: {
    source_document: string;
    confidence_score: number;
    page_count: number;
    ms_per_page: number;
  }) =>
    apiJson<SingleItemResponse<F30OcrJobItem>>('/api/v2/prod/neural-ocr/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteOcrJob: (id: string) =>
    apiJson<{ deleted: boolean }>(
      `/api/v2/prod/neural-ocr/jobs/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),
};
