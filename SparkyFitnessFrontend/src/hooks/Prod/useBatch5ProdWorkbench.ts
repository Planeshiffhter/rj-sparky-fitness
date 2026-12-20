import { useCallback, useEffect, useState } from 'react';
import {
  type Batch5HealthStatus,
  type F21BenchmarkItem,
  type F22CrdtSnapshotItem,
  type F23ReportScheduleItem,
  type F24ExportJobItem,
  type F25ExperimentAssignmentItem,
  batch5ProdApi,
} from '@/api/Prod/batch5ProdApi';

export type Batch5Tab = 'f21' | 'f22' | 'f23' | 'f24' | 'f25';

export function useBatch5ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch5Tab>('f21');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [degraded, setDegraded] = useState<boolean>(false);

  const [health, setHealth] = useState<Batch5HealthStatus[]>([]);
  const [benchmarks, setBenchmarks] = useState<F21BenchmarkItem[]>([]);
  const [snapshots, setSnapshots] = useState<F22CrdtSnapshotItem[]>([]);
  const [schedules, setSchedules] = useState<F23ReportScheduleItem[]>([]);
  const [exportJobs, setExportJobs] = useState<F24ExportJobItem[]>([]);
  const [assignments, setAssignments] = useState<F25ExperimentAssignmentItem[]>(
    []
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, b, sn, sc, ej, asg] = await Promise.all([
        batch5ProdApi.getHealth(),
        batch5ProdApi.listBenchmarks(),
        batch5ProdApi.listSnapshots(),
        batch5ProdApi.listSchedules(),
        batch5ProdApi.listExportJobs(),
        batch5ProdApi.listAssignments(),
      ]);
      setHealth(h);
      setBenchmarks(b.items);
      setSnapshots(sn.items);
      setSchedules(sc.items);
      setExportJobs(ej.items);
      setAssignments(asg.items);
      setDegraded(
        h.some((x) => x.degraded) ||
          Boolean(
            b.degraded_fallback_used ||
            sn.degraded_fallback_used ||
            sc.degraded_fallback_used ||
            ej.degraded_fallback_used ||
            asg.degraded_fallback_used
          )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 5 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      batch5ProdApi.getHealth(),
      batch5ProdApi.listBenchmarks(),
      batch5ProdApi.listSnapshots(),
      batch5ProdApi.listSchedules(),
      batch5ProdApi.listExportJobs(),
      batch5ProdApi.listAssignments(),
    ])
      .then(([h, b, sn, sc, ej, asg]) => {
        if (!active) return;
        setHealth(h);
        setBenchmarks(b.items);
        setSnapshots(sn.items);
        setSchedules(sc.items);
        setExportJobs(ej.items);
        setAssignments(asg.items);
        setDegraded(
          h.some((x) => x.degraded) ||
            Boolean(
              b.degraded_fallback_used ||
              sn.degraded_fallback_used ||
              sc.degraded_fallback_used ||
              ej.degraded_fallback_used ||
              asg.degraded_fallback_used
            )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 5 workbench'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createBenchmark = useCallback(
    async (
      routeKey: string,
      singleflightKey: string,
      baselineMs: number,
      observedMs: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch5ProdApi.createBenchmark({
          route_key: routeKey,
          singleflight_key: singleflightKey,
          baseline_p95_ms: baselineMs,
          observed_p95_ms: observedMs,
        });
        setSuccessMessage('Edge caching benchmark recorded.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to create benchmark'
        );
      }
    },
    [refreshAll]
  );

  const deleteBenchmark = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch5ProdApi.deleteBenchmark(id);
        setSuccessMessage('Benchmark archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete benchmark'
        );
      }
    },
    [refreshAll]
  );

  const createSnapshot = useCallback(
    async (
      documentKey: string,
      deltaB64: string,
      activeEditors: number,
      propMs: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch5ProdApi.createSnapshot({
          document_key: documentKey,
          delta_payload_b64: deltaB64,
          active_editors_count: activeEditors,
          propagation_p95_ms: propMs,
        });
        setSuccessMessage('CRDT snapshot synced.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to sync CRDT snapshot'
        );
      }
    },
    [refreshAll]
  );

  const deleteSnapshot = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch5ProdApi.deleteSnapshot(id);
        setSuccessMessage('CRDT snapshot deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete snapshot'
        );
      }
    },
    [refreshAll]
  );

  const createSchedule = useCallback(
    async (dashboardSlug: string, cronExpr: string, renderMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch5ProdApi.createSchedule({
          dashboard_slug: dashboardSlug,
          cron_expression: cronExpr,
          render_p95_ms: renderMs,
        });
        setSuccessMessage('Embedded BI schedule created.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to create schedule'
        );
      }
    },
    [refreshAll]
  );

  const deleteSchedule = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch5ProdApi.deleteSchedule(id);
        setSuccessMessage('Schedule revoked.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete schedule'
        );
      }
    },
    [refreshAll]
  );

  const createExportJob = useCallback(
    async (templateId: string, pdfaProfile: string, renderMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch5ProdApi.createExportJob({
          template_id: templateId,
          pdfa_profile: pdfaProfile,
          render_p95_ms: renderMs,
        });
        setSuccessMessage('Deterministic PDF export job queued.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to create export job'
        );
      }
    },
    [refreshAll]
  );

  const deleteExportJob = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch5ProdApi.deleteExportJob(id);
        setSuccessMessage('Export job deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete export job'
        );
      }
    },
    [refreshAll]
  );

  const createAssignment = useCallback(
    async (flagKey: string, subjectKey: string, rolloutPct: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch5ProdApi.createAssignment({
          flag_key: flagKey,
          subject_key: subjectKey,
          rollout_percentage: rolloutPct,
        });
        setSuccessMessage('Feature flag assignment evaluated.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to evaluate flag'
        );
      }
    },
    [refreshAll]
  );

  const deleteAssignment = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch5ProdApi.deleteAssignment(id);
        setSuccessMessage('Flag assignment archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete assignment'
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
    benchmarks,
    snapshots,
    schedules,
    exportJobs,
    assignments,
    refreshAll,
    createBenchmark,
    deleteBenchmark,
    createSnapshot,
    deleteSnapshot,
    createSchedule,
    deleteSchedule,
    createExportJob,
    deleteExportJob,
    createAssignment,
    deleteAssignment,
  };
}
