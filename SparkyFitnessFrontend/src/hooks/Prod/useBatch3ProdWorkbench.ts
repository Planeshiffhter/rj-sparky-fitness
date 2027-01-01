import { useCallback, useEffect, useState } from 'react';
import {
  Batch3ApiError,
  type Batch3HealthResponse,
  type CiQualitySnapshotRecord,
  type CloudEventOutboxRecord,
  type McpInvocationRecord,
  type SearchCheckpointRecord,
  type TelemetryWindowRecord,
  createCiSnapshot,
  createMcpInvocation,
  createOutboxEvent,
  createSearchCheckpoint,
  createTelemetryWindow,
  deleteCiSnapshot,
  deleteMcpInvocation,
  deleteOutboxEvent,
  deleteSearchCheckpoint,
  deleteTelemetryWindow,
  getF11Health,
  getF12Health,
  getF13Health,
  getF14Health,
  getF15Health,
  listCiSnapshots,
  listMcpInvocations,
  listOutboxEvents,
  listSearchCheckpoints,
  listTelemetryWindows,
  updateCiSnapshot,
  updateMcpInvocation,
  updateOutboxEvent,
  updateSearchCheckpoint,
  updateTelemetryWindow,
} from '@/api/Prod/batch3ProdApi';

export type Batch3TabId = 'f11' | 'f12' | 'f13' | 'f14' | 'f15';

function makeKey(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatErr(err: unknown): string {
  if (err instanceof Batch3ApiError) {
    return `${err.code} (${String(err.status)}): ${err.message}`;
  }
  return err instanceof Error ? err.message : 'Unexpected error occurred.';
}

export function useBatch3ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch3TabId>('f11');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [health, setHealth] = useState<Batch3HealthResponse | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [windows, setWindows] = useState<TelemetryWindowRecord[]>([]);
  const [invocations, setInvocations] = useState<McpInvocationRecord[]>([]);
  const [events, setEvents] = useState<CloudEventOutboxRecord[]>([]);
  const [checkpoints, setCheckpoints] = useState<SearchCheckpointRecord[]>([]);
  const [snapshots, setSnapshots] = useState<CiQualitySnapshotRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        if (activeTab === 'f11') {
          const [h, items] = await Promise.all([
            getF11Health(),
            listTelemetryWindows(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setWindows(items);
          }
        } else if (activeTab === 'f12') {
          const [h, items] = await Promise.all([
            getF12Health(),
            listMcpInvocations(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setInvocations(items);
          }
        } else if (activeTab === 'f13') {
          const [h, items] = await Promise.all([
            getF13Health(),
            listOutboxEvents(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setEvents(items);
          }
        } else if (activeTab === 'f14') {
          const [h, items] = await Promise.all([
            getF14Health(),
            listSearchCheckpoints(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setCheckpoints(items);
          }
        } else {
          const [h, items] = await Promise.all([
            getF15Health(),
            listCiSnapshots(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setSnapshots(items);
          }
        }
      } catch (err) {
        if (!cancelled) setErrorMessage(formatErr(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void Promise.resolve().then(() => {
      if (!cancelled) {
        setLoading(true);
        setErrorMessage(null);
      }
      return run();
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab, refreshTick]);

  const selectTab = useCallback((tab: Batch3TabId) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setActiveTab(tab);
  }, []);

  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  const addWindow = useCallback(async (serviceName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const now = new Date().toISOString();
      const created = await createTelemetryWindow(
        {
          service_name: serviceName,
          window_start: now,
          window_end: now,
          request_count: 100,
          error_count: 0,
          p95_latency_ms: 42,
        },
        makeKey('f11')
      );
      setWindows((prev) => [created, ...prev]);
      setSuccessMessage(
        `Recorded telemetry window for "${created.service_name}".`
      );
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const closeWindow = useCallback(async (row: TelemetryWindowRecord) => {
    try {
      const updated = await updateTelemetryWindow(row.id, {
        status: 'closed',
        expected_version: row.version,
      });
      setWindows((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Closed telemetry window.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeWindow = useCallback(async (id: string) => {
    try {
      await deleteTelemetryWindow(id);
      setWindows((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted telemetry window.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addInvocation = useCallback(async (toolName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createMcpInvocation(
        { tool_name: toolName, capability_scope: 'mcp:invoke' },
        makeKey('f12')
      );
      setInvocations((prev) => [created, ...prev]);
      setSuccessMessage(`Queued MCP invocation "${created.tool_name}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const approveInvocation = useCallback(async (row: McpInvocationRecord) => {
    try {
      const updated = await updateMcpInvocation(row.id, {
        approval_status: 'approved',
        expected_version: row.version,
      });
      setInvocations((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Approved MCP invocation.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeInvocation = useCallback(async (id: string) => {
    try {
      await deleteMcpInvocation(id);
      setInvocations((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted MCP invocation.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addEvent = useCallback(async (eventType: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createOutboxEvent(
        { event_type: eventType, event_source: '/api/v2/cloudevents-outbox' },
        makeKey('f13')
      );
      setEvents((prev) => [created, ...prev]);
      setSuccessMessage(`Enqueued outbox event "${created.event_type}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const markEventDispatched = useCallback(
    async (row: CloudEventOutboxRecord) => {
      try {
        const updated = await updateOutboxEvent(row.id, {
          dispatch_status: 'dispatched',
          expected_version: row.version,
        });
        setEvents((prev) =>
          prev.map((x) => (x.id === updated.id ? updated : x))
        );
        setSuccessMessage('Marked event dispatched.');
      } catch (err) {
        setErrorMessage(formatErr(err));
      }
    },
    []
  );

  const removeEvent = useCallback(async (id: string) => {
    try {
      await deleteOutboxEvent(id);
      setEvents((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted outbox event.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addCheckpoint = useCallback(async (indexName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createSearchCheckpoint(
        { index_name: indexName, cursor_token: 'cursor-001' },
        makeKey('f14')
      );
      setCheckpoints((prev) => [created, ...prev]);
      setSuccessMessage(`Created search checkpoint "${created.index_name}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const markCheckpointSyncing = useCallback(
    async (row: SearchCheckpointRecord) => {
      try {
        const updated = await updateSearchCheckpoint(row.id, {
          status: 'syncing',
          expected_version: row.version,
        });
        setCheckpoints((prev) =>
          prev.map((x) => (x.id === updated.id ? updated : x))
        );
        setSuccessMessage('Updated checkpoint status.');
      } catch (err) {
        setErrorMessage(formatErr(err));
      }
    },
    []
  );

  const removeCheckpoint = useCallback(async (id: string) => {
    try {
      await deleteSearchCheckpoint(id);
      setCheckpoints((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted search checkpoint.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addSnapshot = useCallback(async (suiteName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createCiSnapshot(
        {
          suite_name: suiteName,
          git_commit_sha: 'HEAD',
          tests_total: 10,
          tests_passed: 10,
          tests_failed: 0,
        },
        makeKey('f15')
      );
      setSnapshots((prev) => [created, ...prev]);
      setSuccessMessage(`Recorded CI snapshot "${created.suite_name}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const markSnapshotDegraded = useCallback(
    async (row: CiQualitySnapshotRecord) => {
      try {
        const updated = await updateCiSnapshot(row.id, {
          status: 'degraded',
          expected_version: row.version,
        });
        setSnapshots((prev) =>
          prev.map((x) => (x.id === updated.id ? updated : x))
        );
        setSuccessMessage('Updated CI snapshot status.');
      } catch (err) {
        setErrorMessage(formatErr(err));
      }
    },
    []
  );

  const removeSnapshot = useCallback(async (id: string) => {
    try {
      await deleteCiSnapshot(id);
      setSnapshots((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted CI snapshot.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  return {
    activeTab,
    loading,
    errorMessage,
    successMessage,
    health,
    windows,
    invocations,
    events,
    checkpoints,
    snapshots,
    selectTab,
    refresh,
    addWindow,
    closeWindow,
    removeWindow,
    addInvocation,
    approveInvocation,
    removeInvocation,
    addEvent,
    markEventDispatched,
    removeEvent,
    addCheckpoint,
    markCheckpointSyncing,
    removeCheckpoint,
    addSnapshot,
    markSnapshotDegraded,
    removeSnapshot,
  };
}
