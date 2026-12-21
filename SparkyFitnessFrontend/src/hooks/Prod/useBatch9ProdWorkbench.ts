import { useCallback, useEffect, useState } from 'react';
import {
  type Batch9HealthStatus,
  type F41KalmanTdeeItem,
  type F42WearableSyncItem,
  type F43ReadinessScoreItem,
  type F44BarcodeScanItem,
  type F45MultimodalMealItem,
  batch9ProdApi,
} from '@/api/Prod/batch9ProdApi';

export type Batch9Tab = 'f41' | 'f42' | 'f43' | 'f44' | 'f45';

export function useBatch9ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch9Tab>('f41');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [degraded, setDegraded] = useState<boolean>(false);

  const [health, setHealth] = useState<Batch9HealthStatus[]>([]);
  const [tdeeEstimates, setTdeeEstimates] = useState<F41KalmanTdeeItem[]>([]);
  const [wearableSyncs, setWearableSyncs] = useState<F42WearableSyncItem[]>([]);
  const [readinessScores, setReadinessScores] = useState<
    F43ReadinessScoreItem[]
  >([]);
  const [barcodeScans, setBarcodeScans] = useState<F44BarcodeScanItem[]>([]);
  const [multimodalMeals, setMultimodalMeals] = useState<
    F45MultimodalMealItem[]
  >([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, t, w, r, b, m] = await Promise.all([
        batch9ProdApi.getHealth(),
        batch9ProdApi.listTdeeEstimates(),
        batch9ProdApi.listWearableSyncs(),
        batch9ProdApi.listReadinessScores(),
        batch9ProdApi.listBarcodeScans(),
        batch9ProdApi.listMultimodalMeals(),
      ]);
      setHealth(h);
      setTdeeEstimates(t.items);
      setWearableSyncs(w.items);
      setReadinessScores(r.items);
      setBarcodeScans(b.items);
      setMultimodalMeals(m.items);
      setDegraded(
        h.some((x) => x.degraded) ||
          Boolean(
            t.degraded_fallback_used ||
            w.degraded_fallback_used ||
            r.degraded_fallback_used ||
            b.degraded_fallback_used ||
            m.degraded_fallback_used
          )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 9 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      batch9ProdApi.getHealth(),
      batch9ProdApi.listTdeeEstimates(),
      batch9ProdApi.listWearableSyncs(),
      batch9ProdApi.listReadinessScores(),
      batch9ProdApi.listBarcodeScans(),
      batch9ProdApi.listMultimodalMeals(),
    ])
      .then(([h, t, w, r, b, m]) => {
        if (!active) return;
        setHealth(h);
        setTdeeEstimates(t.items);
        setWearableSyncs(w.items);
        setReadinessScores(r.items);
        setBarcodeScans(b.items);
        setMultimodalMeals(m.items);
        setDegraded(
          h.some((x) => x.degraded) ||
            Boolean(
              t.degraded_fallback_used ||
              w.degraded_fallback_used ||
              r.degraded_fallback_used ||
              b.degraded_fallback_used ||
              m.degraded_fallback_used
            )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 9 workbench'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createTdeeEstimate = useCallback(
    async (weightKg: number, avgIntakeKcal: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch9ProdApi.createTdeeEstimate({
          observed_weight_kg: weightKg,
          avg_intake_kcal: avgIntakeKcal,
          prior_tdee_kcal: 2450,
        });
        setSuccessMessage('Kalman TDEE estimate computed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to compute Kalman TDEE'
        );
      }
    },
    [refreshAll]
  );

  const deleteTdeeEstimate = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch9ProdApi.deleteTdeeEstimate(id);
        setSuccessMessage('TDEE estimate deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete TDEE estimate'
        );
      }
    },
    [refreshAll]
  );

  const createWearableSync = useCallback(
    async (
      provider: 'garmin' | 'oura' | 'whoop' | 'apple_health' | 'fitbit',
      records: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch9ProdApi.createWearableSync({
          provider,
          oauth_token: 'ephemeral-session-oauth-token',
          records_ingested: records,
          sync_uptime_bps: 9960,
        });
        setSuccessMessage('Wearable hub sync recorded.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to sync wearable'
        );
      }
    },
    [refreshAll]
  );

  const deleteWearableSync = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch9ProdApi.deleteWearableSync(id);
        setSuccessMessage('Wearable sync removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to remove wearable sync'
        );
      }
    },
    [refreshAll]
  );

  const createReadinessScore = useCallback(
    async (hrvMs: number, rhrBpm: number, sleepHours: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch9ProdApi.createReadinessScore({
          device_class: 'watch',
          hrv_ms: hrvMs,
          rhr_bpm: rhrBpm,
          sleep_hours: sleepHours,
        });
        setSuccessMessage('Readiness and strain score logged.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to log readiness score'
        );
      }
    },
    [refreshAll]
  );

  const deleteReadinessScore = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch9ProdApi.deleteReadinessScore(id);
        setSuccessMessage('Readiness score deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to delete readiness score'
        );
      }
    },
    [refreshAll]
  );

  const createBarcodeScan = useCallback(
    async (gtin: string, productName: string, caloriesKcal: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch9ProdApi.createBarcodeScan({
          barcode_gtin: gtin,
          product_name: productName,
          calories_kcal: caloriesKcal,
          protein_g: 24,
          scan_latency_ms: 140,
        });
        setSuccessMessage('Barcode scan logged.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to log barcode scan'
        );
      }
    },
    [refreshAll]
  );

  const deleteBarcodeScan = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch9ProdApi.deleteBarcodeScan(id);
        setSuccessMessage('Barcode scan removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete barcode scan'
        );
      }
    },
    [refreshAll]
  );

  const createMultimodalMeal = useCallback(
    async (grams: number, kcal: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch9ProdApi.createMultimodalMeal({
          input_modality: 'plate_photo',
          locale_code: 'en-US',
          estimated_grams: grams,
          estimated_kcal: kcal,
          log_latency_ms: 1950,
          ephemeral_media_purged: true,
          media_ref: 'ephemeral://plate-capture-001',
        });
        setSuccessMessage('Multimodal meal logged.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to log multimodal meal'
        );
      }
    },
    [refreshAll]
  );

  const deleteMultimodalMeal = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch9ProdApi.deleteMultimodalMeal(id);
        setSuccessMessage('Multimodal meal deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to delete multimodal meal'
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
    tdeeEstimates,
    wearableSyncs,
    readinessScores,
    barcodeScans,
    multimodalMeals,
    refreshAll,
    createTdeeEstimate,
    deleteTdeeEstimate,
    createWearableSync,
    deleteWearableSync,
    createReadinessScore,
    deleteReadinessScore,
    createBarcodeScan,
    deleteBarcodeScan,
    createMultimodalMeal,
    deleteMultimodalMeal,
  };
}
