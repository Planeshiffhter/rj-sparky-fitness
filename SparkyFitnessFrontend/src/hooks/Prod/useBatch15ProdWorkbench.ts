import { useCallback, useEffect, useState } from 'react';
import {
  type Batch15HealthStatus,
  type F71SovereignPackItem,
  type F72RetentionExperimentItem,
  type F73CoachMarketplaceItem,
  type F74WellnessMcpItem,
  type F75HydrationSweatItem,
  batch15ProdApi,
} from '@/api/Prod/batch15ProdApi';

export type Batch15Tab = 'f71' | 'f72' | 'f73' | 'f74' | 'f75';

export function useBatch15ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch15Tab>('f71');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch15HealthStatus[]>([]);
  const [sovereignPacks, setSovereignPacks] = useState<F71SovereignPackItem[]>(
    []
  );
  const [experiments, setExperiments] = useState<F72RetentionExperimentItem[]>(
    []
  );
  const [coachPrograms, setCoachPrograms] = useState<F73CoachMarketplaceItem[]>(
    []
  );
  const [mcpGrants, setMcpGrants] = useState<F74WellnessMcpItem[]>([]);
  const [hydrationModels, setHydrationModels] = useState<
    F75HydrationSweatItem[]
  >([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f71, f72, f73, f74, f75] = await Promise.all([
        batch15ProdApi.getHealth(),
        batch15ProdApi.listSovereignPacks(),
        batch15ProdApi.listExperiments(),
        batch15ProdApi.listCoachPrograms(),
        batch15ProdApi.listMcpGrants(),
        batch15ProdApi.listHydrationModels(),
      ]);
      setHealth(h);
      setSovereignPacks(f71.items);
      setExperiments(f72.items);
      setCoachPrograms(f73.items);
      setMcpGrants(f74.items);
      setHydrationModels(f75.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f71.degraded_fallback_used) ||
        Boolean(f72.degraded_fallback_used) ||
        Boolean(f73.degraded_fallback_used) ||
        Boolean(f74.degraded_fallback_used) ||
        Boolean(f75.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 15 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f71, f72, f73, f74, f75] = await Promise.all([
          batch15ProdApi.getHealth(),
          batch15ProdApi.listSovereignPacks(),
          batch15ProdApi.listExperiments(),
          batch15ProdApi.listCoachPrograms(),
          batch15ProdApi.listMcpGrants(),
          batch15ProdApi.listHydrationModels(),
        ]);
        if (!active) return;
        setHealth(h);
        setSovereignPacks(f71.items);
        setExperiments(f72.items);
        setCoachPrograms(f73.items);
        setMcpGrants(f74.items);
        setHydrationModels(f75.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f71.degraded_fallback_used) ||
          Boolean(f72.degraded_fallback_used) ||
          Boolean(f73.degraded_fallback_used) ||
          Boolean(f74.degraded_fallback_used) ||
          Boolean(f75.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 15 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createSovereignPack = useCallback(
    async (
      deploymentMode: 'docker_single' | 'helm_vpc' | 'air_gapped_bundle'
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch15ProdApi.createSovereignPack({
          deployment_mode: deploymentMode,
          ollama_local_enabled: true,
          air_gapped_verified: true,
          docker_pull_count: 55_000,
          paid_ent_sla_tier: true,
        });
        setSovereignPacks((prev) => [res.item, ...prev]);
        setSuccessMessage('Packaged air-gapped sovereign Docker/Helm bundle');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteSovereignPack = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch15ProdApi.deleteSovereignPack(id);
      setSovereignPacks((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted sovereign pack');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createExperiment = useCallback(async (experimentKey: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch15ProdApi.createExperiment({
        experiment_key: experimentKey,
        cohort_anonymized: true,
        global_frequency_cap_per_day: 2,
        experiments_per_quarter: 24,
        free_to_pro_lift_pct: 16.5,
      });
      setExperiments((prev) => [res.item, ...prev]);
      setSuccessMessage('Launched retention experiment');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteExperiment = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch15ProdApi.deleteExperiment(id);
      setExperiments((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted retention experiment');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createCoachProgram = useCallback(
    async (programTitle: string, priceCents: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch15ProdApi.createCoachProgram({
          program_title: programTitle,
          r19_cert_verified: true,
          coach_rating_score: 4.8,
          program_price_cents: priceCents,
          annualized_gmv_usd: 2_300_000,
        });
        setCoachPrograms((prev) => [res.item, ...prev]);
        setSuccessMessage('Published verified coach program');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteCoachProgram = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch15ProdApi.deleteCoachProgram(id);
      setCoachPrograms((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted coach program');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createMcpGrant = useCallback(async (agentClientName: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch15ProdApi.createMcpGrant({
        agent_client_name: agentClientName,
        metric_scope_list: ['workouts:read', 'macros:read'],
        r22_oauth_scoped: true,
        r38_firewall_passed: true,
        pro_mcp_adoption_pct: 18,
      });
      setMcpGrants((prev) => [res.item, ...prev]);
      setSuccessMessage('Issued scoped personal wellness MCP grant');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteMcpGrant = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch15ProdApi.deleteMcpGrant(id);
      setMcpGrants((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Revoked wellness MCP grant');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createHydrationModel = useCallback(
    async (ambientTempC: number, sweatRateLPerHr: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch15ProdApi.createHydrationModel({
          ambient_temp_c: ambientTempC,
          sweat_rate_l_per_hr: sweatRateLPerHr,
          sodium_mg_per_hr: 850,
          fluid_loss_error_pct: 6.2,
          coarse_weather_loc_only: true,
          weigh_in_calibrated: true,
        });
        setHydrationModels((prev) => [res.item, ...prev]);
        setSuccessMessage('Calibrated hydration & sweat-rate model');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteHydrationModel = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch15ProdApi.deleteHydrationModel(id);
      setHydrationModels((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted hydration model');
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
    sovereignPacks,
    experiments,
    coachPrograms,
    mcpGrants,
    hydrationModels,
    refreshAll,
    createSovereignPack,
    deleteSovereignPack,
    createExperiment,
    deleteExperiment,
    createCoachProgram,
    deleteCoachProgram,
    createMcpGrant,
    deleteMcpGrant,
    createHydrationModel,
    deleteHydrationModel,
  };
}
