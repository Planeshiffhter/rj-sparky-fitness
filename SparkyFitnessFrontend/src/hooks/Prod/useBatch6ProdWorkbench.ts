import { useCallback, useEffect, useState } from 'react';
import {
  type Batch6HealthStatus,
  type F26DeliveryItem,
  type F27ScimSyncItem,
  type F28GraphEntityItem,
  type F29VoiceSessionItem,
  type F30OcrJobItem,
  batch6ProdApi,
} from '@/api/Prod/batch6ProdApi';

export type Batch6Tab = 'f26' | 'f27' | 'f28' | 'f29' | 'f30';

export function useBatch6ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch6Tab>('f26');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [degraded, setDegraded] = useState<boolean>(false);

  const [health, setHealth] = useState<Batch6HealthStatus[]>([]);
  const [deliveries, setDeliveries] = useState<F26DeliveryItem[]>([]);
  const [scimSyncs, setScimSyncs] = useState<F27ScimSyncItem[]>([]);
  const [graphEntities, setGraphEntities] = useState<F28GraphEntityItem[]>([]);
  const [voiceSessions, setVoiceSessions] = useState<F29VoiceSessionItem[]>([]);
  const [ocrJobs, setOcrJobs] = useState<F30OcrJobItem[]>([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, d, sc, ge, vs, ocr] = await Promise.all([
        batch6ProdApi.getHealth(),
        batch6ProdApi.listDeliveries(),
        batch6ProdApi.listScimSyncs(),
        batch6ProdApi.listGraphEntities(),
        batch6ProdApi.listVoiceSessions(),
        batch6ProdApi.listOcrJobs(),
      ]);
      setHealth(h);
      setDeliveries(d.items);
      setScimSyncs(sc.items);
      setGraphEntities(ge.items);
      setVoiceSessions(vs.items);
      setOcrJobs(ocr.items);
      setDegraded(
        h.some((x) => x.degraded) ||
          Boolean(
            d.degraded_fallback_used ||
            sc.degraded_fallback_used ||
            ge.degraded_fallback_used ||
            vs.degraded_fallback_used ||
            ocr.degraded_fallback_used
          )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 6 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      batch6ProdApi.getHealth(),
      batch6ProdApi.listDeliveries(),
      batch6ProdApi.listScimSyncs(),
      batch6ProdApi.listGraphEntities(),
      batch6ProdApi.listVoiceSessions(),
      batch6ProdApi.listOcrJobs(),
    ])
      .then(([h, d, sc, ge, vs, ocr]) => {
        if (!active) return;
        setHealth(h);
        setDeliveries(d.items);
        setScimSyncs(sc.items);
        setGraphEntities(ge.items);
        setVoiceSessions(vs.items);
        setOcrJobs(ocr.items);
        setDegraded(
          h.some((x) => x.degraded) ||
            Boolean(
              d.degraded_fallback_used ||
              sc.degraded_fallback_used ||
              ge.degraded_fallback_used ||
              vs.degraded_fallback_used ||
              ocr.degraded_fallback_used
            )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 6 workbench'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createDelivery = useCallback(
    async (recipientAddress: string, latencyMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch6ProdApi.createDelivery({
          direction: 'outbound',
          recipient_address: recipientAddress,
          mta_sts_policy: 'enforce',
          enqueue_latency_ms: latencyMs,
        });
        setSuccessMessage('Branded email delivery enqueued.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to enqueue delivery'
        );
      }
    },
    [refreshAll]
  );

  const deleteDelivery = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch6ProdApi.deleteDelivery(id);
        setSuccessMessage('Delivery record archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete delivery'
        );
      }
    },
    [refreshAll]
  );

  const createScimSync = useCallback(
    async (groupExternalId: string, propagationMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch6ProdApi.createScimSync({
          idp_protocol: 'oidc',
          scim_group_external_id: groupExternalId,
          propagation_ms: propagationMs,
        });
        setSuccessMessage('SCIM sync recorded.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to record SCIM sync'
        );
      }
    },
    [refreshAll]
  );

  const deleteScimSync = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch6ProdApi.deleteScimSync(id);
        setSuccessMessage('SCIM sync archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete SCIM sync'
        );
      }
    },
    [refreshAll]
  );

  const createGraphEntity = useCallback(
    async (entityKey: string, entityType: string, queryMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch6ProdApi.createGraphEntity({
          entity_key: entityKey,
          entity_type: entityType,
          query_p95_ms: queryMs,
        });
        setSuccessMessage('LightRAG entity indexed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to index graph entity'
        );
      }
    },
    [refreshAll]
  );

  const deleteGraphEntity = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch6ProdApi.deleteGraphEntity(id);
        setSuccessMessage('Graph entity deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete graph entity'
        );
      }
    },
    [refreshAll]
  );

  const createVoiceSession = useCallback(
    async (localeCode: string, ttfaMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch6ProdApi.createVoiceSession({
          locale_code: localeCode,
          codec: 'opus',
          vad_confidence: 96,
          ttfa_ms: ttfaMs,
        });
        setSuccessMessage('Voice session started.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to start voice session'
        );
      }
    },
    [refreshAll]
  );

  const deleteVoiceSession = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch6ProdApi.deleteVoiceSession(id);
        setSuccessMessage('Voice session closed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete voice session'
        );
      }
    },
    [refreshAll]
  );

  const createOcrJob = useCallback(
    async (sourceDoc: string, confidence: number, msPerPage: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch6ProdApi.createOcrJob({
          source_document: sourceDoc,
          confidence_score: confidence,
          page_count: 2,
          ms_per_page: msPerPage,
        });
        setSuccessMessage('Neural OCR job queued.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to queue OCR job'
        );
      }
    },
    [refreshAll]
  );

  const deleteOcrJob = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch6ProdApi.deleteOcrJob(id);
        setSuccessMessage('OCR job deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete OCR job'
        );
      }
    },
    [refreshAll]
  );

  return {
    activeTab,
    setActiveTab,
    loading,
    error,
    successMessage,
    degraded,
    health,
    deliveries,
    scimSyncs,
    graphEntities,
    voiceSessions,
    ocrJobs,
    refreshAll,
    createDelivery,
    deleteDelivery,
    createScimSync,
    deleteScimSync,
    createGraphEntity,
    deleteGraphEntity,
    createVoiceSession,
    deleteVoiceSession,
    createOcrJob,
    deleteOcrJob,
  };
}
