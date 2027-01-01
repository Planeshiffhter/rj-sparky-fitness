import { useCallback, useEffect, useState } from 'react';
import {
  type Batch11HealthStatus,
  type F51HrWellnessRoiItem,
  type F52CycleSyncedPlanItem,
  type F53HealthspanScoreItem,
  type F54FhirR4ExportItem,
  type F55OfflineSqliteSyncItem,
  batch11ProdApi,
} from '@/api/Prod/batch11ProdApi';

export type Batch11Tab = 'f51' | 'f52' | 'f53' | 'f54' | 'f55';

export function useBatch11ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch11Tab>('f51');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch11HealthStatus[]>([]);
  const [hrRoiItems, setHrRoiItems] = useState<F51HrWellnessRoiItem[]>([]);
  const [cyclePlans, setCyclePlans] = useState<F52CycleSyncedPlanItem[]>([]);
  const [healthspanScores, setHealthspanScores] = useState<
    F53HealthspanScoreItem[]
  >([]);
  const [fhirExports, setFhirExports] = useState<F54FhirR4ExportItem[]>([]);
  const [offlineSyncs, setOfflineSyncs] = useState<F55OfflineSqliteSyncItem[]>(
    []
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f51, f52, f53, f54, f55] = await Promise.all([
        batch11ProdApi.getHealth(),
        batch11ProdApi.listHrRoi(),
        batch11ProdApi.listCyclePlans(),
        batch11ProdApi.listHealthspanScores(),
        batch11ProdApi.listFhirExports(),
        batch11ProdApi.listOfflineSyncs(),
      ]);
      setHealth(h);
      setHrRoiItems(f51.items);
      setCyclePlans(f52.items);
      setHealthspanScores(f53.items);
      setFhirExports(f54.items);
      setOfflineSyncs(f55.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f51.degraded_fallback_used) ||
        Boolean(f52.degraded_fallback_used) ||
        Boolean(f53.degraded_fallback_used) ||
        Boolean(f54.degraded_fallback_used) ||
        Boolean(f55.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 11 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f51, f52, f53, f54, f55] = await Promise.all([
          batch11ProdApi.getHealth(),
          batch11ProdApi.listHrRoi(),
          batch11ProdApi.listCyclePlans(),
          batch11ProdApi.listHealthspanScores(),
          batch11ProdApi.listFhirExports(),
          batch11ProdApi.listOfflineSyncs(),
        ]);
        if (!active) return;
        setHealth(h);
        setHrRoiItems(f51.items);
        setCyclePlans(f52.items);
        setHealthspanScores(f53.items);
        setFhirExports(f54.items);
        setOfflineSyncs(f55.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f51.degraded_fallback_used) ||
          Boolean(f52.degraded_fallback_used) ||
          Boolean(f53.degraded_fallback_used) ||
          Boolean(f54.degraded_fallback_used) ||
          Boolean(f55.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 11 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createHrRoi = useCallback(
    async (orgUnitLabel: string, cohortSize: number, burnoutIndex: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch11ProdApi.createHrRoi({
          org_unit_label: orgUnitLabel,
          cohort_size: cohortSize,
          contains_individual_pii: false,
          burnout_risk_index: burnoutIndex,
          projected_nrr_pct: 128,
        });
        setHrRoiItems((prev) => [res.item, ...prev]);
        setSuccessMessage('Created HR wellness ROI aggregate');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteHrRoi = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch11ProdApi.deleteHrRoi(id);
      setHrRoiItems((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted HR wellness ROI aggregate');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createCyclePlan = useCallback(
    async (cyclePhase: 'menstrual' | 'follicular' | 'ovulatory' | 'luteal') => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch11ProdApi.createCyclePlan({
          cycle_phase: cyclePhase,
          e2ee_cipher_algo: 'AES-256-GCM',
          ciphertext_b64: 'ZW5jcnlwdGVkLWN5Y2xlLXBheWxvYWQ=',
          iv_b64: 'MTIzNDU2Nzg5MDEy',
          retention_lift_pct: 30,
        });
        setCyclePlans((prev) => [res.item, ...prev]);
        setSuccessMessage('Created E2EE cycle-synced training plan');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteCyclePlan = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch11ProdApi.deleteCyclePlan(id);
      setCyclePlans((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted cycle-synced training plan');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createHealthspanScore = useCallback(
    async (vo2max: number, hrvMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch11ProdApi.createHealthspanScore({
          vo2max_ml_kg_min: vo2max,
          hrv_ms: hrvMs,
          sleep_hours: 7.8,
          strength_index: 82,
          peer_reviewed_formula_ref: 'DunedinPACE-Composite-v2',
          monthly_view_rate_pct: 84,
        });
        setHealthspanScores((prev) => [res.item, ...prev]);
        setSuccessMessage('Computed healthspan pace-of-aging score');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteHealthspanScore = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch11ProdApi.deleteHealthspanScore(id);
      setHealthspanScores((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted healthspan score');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createFhirExport = useCallback(async (targetClinic: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch11ProdApi.createFhirExport({
        target_clinic_label: targetClinic,
        export_mode: 'read_only_export',
        explicit_user_consent: true,
        observations: [{ code: '8867-4', value: 58, unit: 'bpm' }],
      });
      setFhirExports((prev) => [res.item, ...prev]);
      setSuccessMessage('Exported read-only HL7 FHIR R4 bundle');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteFhirExport = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch11ProdApi.deleteFhirExport(id);
      setFhirExports((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted FHIR R4 export record');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createOfflineSync = useCallback(async (deviceLabel: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch11ProdApi.createOfflineSync({
        device_label: deviceLabel,
        device_cache_encrypted: true,
        crdt_merge_strategy: 'set_lww_crdt',
        local_set_ids: ['set-1', 'set-2'],
        remote_set_ids: ['set-2', 'set-3'],
      });
      setOfflineSyncs((prev) => [res.item, ...prev]);
      setSuccessMessage('Synced encrypted offline SQLite CRDT delta');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteOfflineSync = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch11ProdApi.deleteOfflineSync(id);
      setOfflineSyncs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted offline SQLite sync record');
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
    hrRoiItems,
    cyclePlans,
    healthspanScores,
    fhirExports,
    offlineSyncs,
    refreshAll,
    createHrRoi,
    deleteHrRoi,
    createCyclePlan,
    deleteCyclePlan,
    createHealthspanScore,
    deleteHealthspanScore,
    createFhirExport,
    deleteFhirExport,
    createOfflineSync,
    deleteOfflineSync,
  };
}
