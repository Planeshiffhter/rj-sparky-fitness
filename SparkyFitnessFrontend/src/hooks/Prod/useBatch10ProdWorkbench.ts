import { useCallback, useEffect, useState } from 'react';
import {
  type Batch10HealthStatus,
  type F46GroceryMealPlanItem,
  type F47HypertrophyPlanItem,
  type F48EnduranceRaceItem,
  type F49TrainerRosterItem,
  type F50CorporateChallengeItem,
  batch10ProdApi,
} from '@/api/Prod/batch10ProdApi';

export type Batch10Tab = 'f46' | 'f47' | 'f48' | 'f49' | 'f50';

export function useBatch10ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch10Tab>('f46');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch10HealthStatus[]>([]);
  const [groceryPlans, setGroceryPlans] = useState<F46GroceryMealPlanItem[]>(
    []
  );
  const [hypertrophyPlans, setHypertrophyPlans] = useState<
    F47HypertrophyPlanItem[]
  >([]);
  const [enduranceModels, setEnduranceModels] = useState<
    F48EnduranceRaceItem[]
  >([]);
  const [trainerRosters, setTrainerRosters] = useState<F49TrainerRosterItem[]>(
    []
  );
  const [corporateChallenges, setCorporateChallenges] = useState<
    F50CorporateChallengeItem[]
  >([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f46, f47, f48, f49, f50] = await Promise.all([
        batch10ProdApi.getHealth(),
        batch10ProdApi.listGroceryPlans(),
        batch10ProdApi.listHypertrophyPlans(),
        batch10ProdApi.listEnduranceModels(),
        batch10ProdApi.listTrainerRosters(),
        batch10ProdApi.listCorporateChallenges(),
      ]);
      setHealth(h);
      setGroceryPlans(f46.items);
      setHypertrophyPlans(f47.items);
      setEnduranceModels(f48.items);
      setTrainerRosters(f49.items);
      setCorporateChallenges(f50.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f46.degraded_fallback_used) ||
        Boolean(f47.degraded_fallback_used) ||
        Boolean(f48.degraded_fallback_used) ||
        Boolean(f49.degraded_fallback_used) ||
        Boolean(f50.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 10 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f46, f47, f48, f49, f50] = await Promise.all([
          batch10ProdApi.getHealth(),
          batch10ProdApi.listGroceryPlans(),
          batch10ProdApi.listHypertrophyPlans(),
          batch10ProdApi.listEnduranceModels(),
          batch10ProdApi.listTrainerRosters(),
          batch10ProdApi.listCorporateChallenges(),
        ]);
        if (!active) return;
        setHealth(h);
        setGroceryPlans(f46.items);
        setHypertrophyPlans(f47.items);
        setEnduranceModels(f48.items);
        setTrainerRosters(f49.items);
        setCorporateChallenges(f50.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f46.degraded_fallback_used) ||
          Boolean(f47.degraded_fallback_used) ||
          Boolean(f48.degraded_fallback_used) ||
          Boolean(f49.degraded_fallback_used) ||
          Boolean(f50.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 10 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createGroceryPlan = useCallback(
    async (
      planTitle: string,
      budgetCents: number,
      estimatedCostCents: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch10ProdApi.createGroceryPlan({
          plan_title: planTitle,
          weekly_budget_cents: budgetCents,
          estimated_cost_cents: estimatedCostCents,
          target_protein_g: 165,
          excluded_allergens: ['peanuts'],
          plan_allergens: [],
          plans_per_week_rate: 3.0,
        });
        setGroceryPlans((prev) => [res.item, ...prev]);
        setSuccessMessage('Created smart grocery meal plan');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteGroceryPlan = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch10ProdApi.deleteGroceryPlan(id);
      setGroceryPlans((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted smart grocery meal plan');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createHypertrophyPlan = useCallback(
    async (mesocycleName: string, weeklySets: number, targetRpe: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch10ProdApi.createHypertrophyPlan({
          mesocycle_name: mesocycleName,
          weekly_sets: weeklySets,
          estimated_1rm_kg: 120,
          target_rpe: targetRpe,
          injury_risk_flag: false,
          pr_progression_pct: 20,
        });
        setHypertrophyPlans((prev) => [res.item, ...prev]);
        setSuccessMessage('Created hypertrophy & auto-deload plan');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteHypertrophyPlan = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch10ProdApi.deleteHypertrophyPlan(id);
      setHypertrophyPlans((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted hypertrophy plan');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createEnduranceModel = useCallback(
    async (
      raceDistance: '5k' | '10k' | 'half_marathon' | 'marathon',
      trimpScore: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch10ProdApi.createEnduranceModel({
          race_distance: raceDistance,
          trimp_score: trimpScore,
          is_indoor_run: false,
          gps_privacy_zone_radius_m: 400,
          prediction_error_pct: 1.9,
        });
        setEnduranceModels((prev) => [res.item, ...prev]);
        setSuccessMessage('Created endurance CTL/ATL race model');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteEnduranceModel = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch10ProdApi.deleteEnduranceModel(id);
      setEnduranceModels((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted endurance race model');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createTrainerRoster = useCallback(
    async (rosterName: string, activeClientCount: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch10ProdApi.createTrainerRoster({
          roster_name: rosterName,
          active_client_count: activeClientCount,
          client_consent_granted: true,
          raw_invite_token: `invite-${Date.now()}`,
          weekly_checkin_cadence: 'weekly',
        });
        setTrainerRosters((prev) => [res.item, ...prev]);
        setSuccessMessage('Created trainer coach roster');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteTrainerRoster = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch10ProdApi.deleteTrainerRoster(id);
      setTrainerRosters((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted trainer coach roster');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createCorporateChallenge = useCallback(
    async (challengeName: string, participantCount: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch10ProdApi.createCorporateChallenge({
          challenge_name: challengeName,
          participant_count: participantCount,
          participation_rate_pct: 68,
          max_daily_steps_per_user: 24000,
          anti_cheat_verified: true,
        });
        setCorporateChallenges((prev) => [res.item, ...prev]);
        setSuccessMessage('Created corporate wellness challenge');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteCorporateChallenge = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch10ProdApi.deleteCorporateChallenge(id);
      setCorporateChallenges((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted corporate wellness challenge');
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
    groceryPlans,
    hypertrophyPlans,
    enduranceModels,
    trainerRosters,
    corporateChallenges,
    refreshAll,
    createGroceryPlan,
    deleteGroceryPlan,
    createHypertrophyPlan,
    deleteHypertrophyPlan,
    createEnduranceModel,
    deleteEnduranceModel,
    createTrainerRoster,
    deleteTrainerRoster,
    createCorporateChallenge,
    deleteCorporateChallenge,
  };
}
