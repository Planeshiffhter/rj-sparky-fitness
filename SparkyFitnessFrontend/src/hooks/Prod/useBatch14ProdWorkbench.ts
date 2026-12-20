import { useCallback, useEffect, useState } from 'react';
import {
  type Batch14HealthStatus,
  type F66FitWrappedReelItem,
  type F67RegionalCuisineItem,
  type F68MenuMacroItem,
  type F69Glp1ProteinItem,
  type F70InjurySubstitutionItem,
  batch14ProdApi,
} from '@/api/Prod/batch14ProdApi';

export type Batch14Tab = 'f66' | 'f67' | 'f68' | 'f69' | 'f70';

export function useBatch14ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch14Tab>('f66');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch14HealthStatus[]>([]);
  const [reels, setReels] = useState<F66FitWrappedReelItem[]>([]);
  const [regionalDishes, setRegionalDishes] = useState<
    F67RegionalCuisineItem[]
  >([]);
  const [menuRecs, setMenuRecs] = useState<F68MenuMacroItem[]>([]);
  const [glp1Guards, setGlp1Guards] = useState<F69Glp1ProteinItem[]>([]);
  const [injurySubs, setInjurySubs] = useState<F70InjurySubstitutionItem[]>([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f66, f67, f68, f69, f70] = await Promise.all([
        batch14ProdApi.getHealth(),
        batch14ProdApi.listFitWrappedReels(),
        batch14ProdApi.listRegionalDishes(),
        batch14ProdApi.listMenuRecs(),
        batch14ProdApi.listGlp1Guards(),
        batch14ProdApi.listInjurySubstitutions(),
      ]);
      setHealth(h);
      setReels(f66.items);
      setRegionalDishes(f67.items);
      setMenuRecs(f68.items);
      setGlp1Guards(f69.items);
      setInjurySubs(f70.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f66.degraded_fallback_used) ||
        Boolean(f67.degraded_fallback_used) ||
        Boolean(f68.degraded_fallback_used) ||
        Boolean(f69.degraded_fallback_used) ||
        Boolean(f70.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 14 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f66, f67, f68, f69, f70] = await Promise.all([
          batch14ProdApi.getHealth(),
          batch14ProdApi.listFitWrappedReels(),
          batch14ProdApi.listRegionalDishes(),
          batch14ProdApi.listMenuRecs(),
          batch14ProdApi.listGlp1Guards(),
          batch14ProdApi.listInjurySubstitutions(),
        ]);
        if (!active) return;
        setHealth(h);
        setReels(f66.items);
        setRegionalDishes(f67.items);
        setMenuRecs(f68.items);
        setGlp1Guards(f69.items);
        setInjurySubs(f70.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f66.degraded_fallback_used) ||
          Boolean(f67.degraded_fallback_used) ||
          Boolean(f68.degraded_fallback_used) ||
          Boolean(f69.degraded_fallback_used) ||
          Boolean(f70.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 14 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createReel = useCallback(async (recapMonth: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch14ProdApi.createFitWrappedReel({
        recap_month: recapMonth,
        aspect_ratio: '9:16',
        social_share_rate_pct: 22,
        opt_in_anonymized_share: true,
        spot_k8s_batched: true,
        r38_highlight_script_enabled: true,
      });
      setReels((prev) => [res.item, ...prev]);
      setSuccessMessage('Rendered 9:16 Fit Wrapped reel');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteReel = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch14ProdApi.deleteFitWrappedReel(id);
      setReels((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted Fit Wrapped reel');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createRegionalDish = useCallback(
    async (
      regionCode: 'india' | 'apac' | 'latam' | 'mena',
      dishName: string
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch14ProdApi.createRegionalDish({
          region_code: regionCode,
          dish_name: dishName,
          macro_accuracy_pct: 95,
          confidence_band_pct: 6.5,
          community_verified: true,
          r42_ontology_linked: true,
        });
        setRegionalDishes((prev) => [res.item, ...prev]);
        setSuccessMessage('Added regional cuisine dish node');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteRegionalDish = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch14ProdApi.deleteRegionalDish(id);
      setRegionalDishes((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted regional cuisine dish node');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createMenuRec = useCallback(
    async (restaurantLabel: string, topDish: string) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch14ProdApi.createMenuRec({
          restaurant_label: restaurantLabel,
          top_dish_recommendation: topDish,
          monthly_usage_count: 4,
          ephemeral_image_purged: true,
          r42_ingredient_fallback_used: false,
          r38_swap_suggested: true,
        });
        setMenuRecs((prev) => [res.item, ...prev]);
        setSuccessMessage('Created restaurant menu macro recommendation');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteMenuRec = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch14ProdApi.deleteMenuRec(id);
      setMenuRecs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted menu macro recommendation');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createGlp1Guard = useCallback(
    async (proteinGPerKg: number, resistanceSessions: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch14ProdApi.createGlp1Guard({
          protein_g_per_kg: proteinGPerKg,
          resistance_sessions_per_week: resistanceSessions,
          non_prescribing_wellness_only: true,
          r38_low_appetite_meals_enabled: true,
        });
        setGlp1Guards((prev) => [res.item, ...prev]);
        setSuccessMessage('Logged GLP-1 muscle-preservation protein guard');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteGlp1Guard = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch14ProdApi.deleteGlp1Guard(id);
      setGlp1Guards((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted GLP-1 protein guard record');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createInjurySub = useCallback(
    async (affectedJoint: string, painSeverity: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch14ProdApi.createInjurySubstitution({
          affected_joint: affectedJoint,
          pain_severity_score: painSeverity,
          original_exercise: 'Barbell Overhead Press',
          substituted_exercise: 'Landmine Press',
          plan_continuity_pct: 90,
          non_diagnostic_acknowledged: true,
        });
        setInjurySubs((prev) => [res.item, ...prev]);
        setSuccessMessage('Created injury-aware workout substitution');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteInjurySub = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch14ProdApi.deleteInjurySubstitution(id);
      setInjurySubs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted injury substitution record');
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
    reels,
    regionalDishes,
    menuRecs,
    glp1Guards,
    injurySubs,
    refreshAll,
    createReel,
    deleteReel,
    createRegionalDish,
    deleteRegionalDish,
    createMenuRec,
    deleteMenuRec,
    createGlp1Guard,
    deleteGlp1Guard,
    createInjurySub,
    deleteInjurySub,
  };
}
