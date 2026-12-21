import { useCallback, useEffect, useState } from 'react';
import {
  type Batch16HealthStatus,
  type F76WhiteLabelGymItem,
  type F77PopulationBenchmarkItem,
  type F78ErgonomicMicrobreakItem,
  type F79OpenWeightEconomicsItem,
  type F80AutonomousNlExecItem,
  batch16ProdApi,
} from '@/api/Prod/batch16ProdApi';

export type Batch16Tab = 'f76' | 'f77' | 'f78' | 'f79' | 'f80';

export function useBatch16ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch16Tab>('f76');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch16HealthStatus[]>([]);
  const [gyms, setGyms] = useState<F76WhiteLabelGymItem[]>([]);
  const [benchmarks, setBenchmarks] = useState<F77PopulationBenchmarkItem[]>(
    []
  );
  const [microbreaks, setMicrobreaks] = useState<F78ErgonomicMicrobreakItem[]>(
    []
  );
  const [openWeightModels, setOpenWeightModels] = useState<
    F79OpenWeightEconomicsItem[]
  >([]);
  const [autonomousExecs, setAutonomousExecs] = useState<
    F80AutonomousNlExecItem[]
  >([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f76, f77, f78, f79, f80] = await Promise.all([
        batch16ProdApi.getHealth(),
        batch16ProdApi.listWhiteLabelGyms(),
        batch16ProdApi.listBenchmarks(),
        batch16ProdApi.listMicrobreaks(),
        batch16ProdApi.listOpenWeightModels(),
        batch16ProdApi.listAutonomousExecs(),
      ]);
      setHealth(h);
      setGyms(f76.items);
      setBenchmarks(f77.items);
      setMicrobreaks(f78.items);
      setOpenWeightModels(f79.items);
      setAutonomousExecs(f80.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f76.degraded_fallback_used) ||
        Boolean(f77.degraded_fallback_used) ||
        Boolean(f78.degraded_fallback_used) ||
        Boolean(f79.degraded_fallback_used) ||
        Boolean(f80.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 16 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f76, f77, f78, f79, f80] = await Promise.all([
          batch16ProdApi.getHealth(),
          batch16ProdApi.listWhiteLabelGyms(),
          batch16ProdApi.listBenchmarks(),
          batch16ProdApi.listMicrobreaks(),
          batch16ProdApi.listOpenWeightModels(),
          batch16ProdApi.listAutonomousExecs(),
        ]);
        if (!active) return;
        setHealth(h);
        setGyms(f76.items);
        setBenchmarks(f77.items);
        setMicrobreaks(f78.items);
        setOpenWeightModels(f79.items);
        setAutonomousExecs(f80.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f76.degraded_fallback_used) ||
          Boolean(f77.degraded_fallback_used) ||
          Boolean(f78.degraded_fallback_used) ||
          Boolean(f79.degraded_fallback_used) ||
          Boolean(f80.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 16 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createGym = useCallback(
    async (gymBrandName: string, customDomain: string) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch16ProdApi.createWhiteLabelGym({
          gym_brand_name: gymBrandName,
          custom_domain: customDomain,
          theme_primary_hex: '#0F766E',
          r22_tenant_isolated: true,
          pwa_wrapper_enabled: true,
          active_white_label_gyms_count: 340,
          monthly_fee_usd: 299,
        });
        setGyms((prev) => [res.item, ...prev]);
        setSuccessMessage('Provisioned white-label gym tenant');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteGym = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch16ProdApi.deleteWhiteLabelGym(id);
      setGyms((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted white-label gym tenant');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createBenchmark = useCallback(async (cohortSegment: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch16ProdApi.createBenchmark({
        cohort_segment: cohortSegment,
        epsilon_dp_budget: 0.5,
        opt_in_verified: true,
        active_ent_contracts_count: 14,
        benchmark_metric_value: 62.4,
      });
      setBenchmarks((prev) => [res.item, ...prev]);
      setSuccessMessage('Published epsilon-DP population benchmark');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteBenchmark = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch16ProdApi.deleteBenchmark(id);
      setBenchmarks((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted population benchmark');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createMicrobreak = useCallback(async (drillName: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch16ProdApi.createMicrobreak({
        drill_name: drillName,
        local_only_idle_detection: true,
        calendar_quiet_hours_respected: true,
        weekly_b2b_dau_pct: 71,
        break_duration_seconds: 120,
      });
      setMicrobreaks((prev) => [res.item, ...prev]);
      setSuccessMessage('Scheduled ergonomic micro-break');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteMicrobreak = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch16ProdApi.deleteMicrobreak(id);
      setMicrobreaks((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted ergonomic micro-break');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createOpenWeightModel = useCallback(
    async (
      modelId: string,
      gpuTier: 'budget_l4' | 'balanced_a40' | 'enterprise_h100'
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch16ProdApi.createOpenWeightModel({
          model_id: modelId,
          weight_license: 'Apache-2.0',
          gpu_tier: gpuTier,
          cost_per_active_user_usd: 0.04,
          gross_margin_pct: 97,
          qwen3_guard_enabled: true,
        });
        setOpenWeightModels((prev) => [res.item, ...prev]);
        setSuccessMessage('Approved open-weight AI model profile');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteOpenWeightModel = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch16ProdApi.deleteOpenWeightModel(id);
      setOpenWeightModels((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted open-weight AI model profile');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createAutonomousExec = useCallback(
    async (
      toolAction:
        | 'sync_garmin_biometrics'
        | 'log_meal_photo_macros'
        | 'trigger_ha_wellness_scene'
        | 'adapt_training_block'
        | 'export_clinician_summary',
      intent: string
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch16ProdApi.createAutonomousExec({
          tool_action: toolAction,
          natural_language_intent: intent,
          r38_private_model_routed: true,
          r03_durable_cron_enabled: true,
          execution_latency_ms: 820,
        });
        setAutonomousExecs((prev) => [res.item, ...prev]);
        setSuccessMessage('Executed autonomous natural-language action');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteAutonomousExec = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch16ProdApi.deleteAutonomousExec(id);
      setAutonomousExecs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted autonomous execution record');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  return {
    activeTab,
    setActiveTab,
    loading,
    degraded,
    error,
    successMessage,
    health,
    gyms,
    benchmarks,
    microbreaks,
    openWeightModels,
    autonomousExecs,
    refreshAll,
    createGym,
    deleteGym,
    createBenchmark,
    deleteBenchmark,
    createMicrobreak,
    deleteMicrobreak,
    createOpenWeightModel,
    deleteOpenWeightModel,
    createAutonomousExec,
    deleteAutonomousExec,
  };
}
