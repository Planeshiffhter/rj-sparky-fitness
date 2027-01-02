import { useCallback, useEffect, useState } from 'react';
import {
  Batch1ApiError,
  applyReviewedLoad,
  type BiometricReadinessRecord,
  lookupMealBarcode,
  estimateMealPhoto,
  findExercises,
  reviewLoad,
  type CoachPortalRecord,
  type NutritionLogRecord,
  type ProdHealthResponse,
  type WearableSyncJobRecord,
  type WorkoutPlanRecord,
  createBiometricReadiness,
  createCoachPortal,
  sharePortalWeek,
  readPortalWeek,
  createNutritionLog,
  createWorkoutPlan,
  deleteBiometricReadiness,
  deleteCoachPortal,
  deleteNutritionLog,
  deleteWearableJob,
  disconnectWearable,
  deleteWorkoutPlan,
  getBiometricReadinessHealth,
  getCoachPortalsHealth,
  getNutritionHealth,
  getWearableSyncHealth,
  getWorkoutPlannerHealth,
  listBiometricReadiness,
  listCoachPortals,
  listNutritionLogs,
  listWearableJobs,
  listWorkoutPlans,
  updateBiometricReadiness,
  updateCoachPortal,
  updateNutritionLog,
  updateWorkoutPlan,
} from '@/api/Prod/batch1ProdApi';

export type FeatureTabId = 'f01' | 'f02' | 'f03' | 'f04' | 'f05';

function makeIdempotencyKey(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Batch1ApiError) {
    return `${err.code} (${String(err.status)}): ${err.message}`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error occurred.';
}

export function useBatch1ProdWorkbench(initialTab: FeatureTabId = 'f01') {
  const [activeTab, setActiveTab] = useState<FeatureTabId>(initialTab);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [health, setHealth] = useState<ProdHealthResponse | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [nutritionLogs, setNutritionLogs] = useState<NutritionLogRecord[]>([]);
  const [workoutPlans, setWorkoutPlans] = useState<WorkoutPlanRecord[]>([]);
  const [wearableJobs, setWearableJobs] = useState<WearableSyncJobRecord[]>([]);
  const [biometricRecords, setBiometricRecords] = useState<
    BiometricReadinessRecord[]
  >([]);
  const [coachPortals, setCoachPortals] = useState<CoachPortalRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const fetchTab = async () => {
      try {
        if (activeTab === 'f01') {
          const [h, items] = await Promise.all([
            getNutritionHealth(),
            listNutritionLogs(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setNutritionLogs(items);
          }
        } else if (activeTab === 'f02') {
          const [h, items] = await Promise.all([
            getWorkoutPlannerHealth(),
            listWorkoutPlans(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setWorkoutPlans(items);
          }
        } else if (activeTab === 'f03') {
          const [h, items] = await Promise.all([
            getWearableSyncHealth(),
            listWearableJobs(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setWearableJobs(items);
          }
        } else if (activeTab === 'f04') {
          const [h, items] = await Promise.all([
            getBiometricReadinessHealth(),
            listBiometricReadiness(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setBiometricRecords(items);
          }
        } else {
          const [h, items] = await Promise.all([
            getCoachPortalsHealth(),
            listCoachPortals(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setCoachPortals(items);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(formatErrorMessage(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void Promise.resolve().then(() => {
      if (!cancelled) {
        setLoading(true);
        setErrorMessage(null);
      }
      return fetchTab();
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab, refreshTick]);

  const selectTab = useCallback((tab: FeatureTabId) => {
    setSuccessMessage(null);
    setErrorMessage(null);
    setActiveTab(tab);
  }, []);

  const refresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  const addNutrition = useCallback(
    async (
      foodName: string,
      calories: number,
      macros: {
        protein_g: number;
        carbs_g: number;
        fat_g: number;
        barcode?: string;
        diary?: { day: string; meal: string };
      }
    ) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createNutritionLog(
          {
            meal_name: foodName,
            calories,
            ...macros,
          },
          makeIdempotencyKey('f01')
        );
        setNutritionLogs((prev) => [created, ...prev]);
        setSuccessMessage(`Logged nutrition entry "${created.meal_name}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
        return false;
      }
    },
    []
  );

  const bumpNutritionCalories = useCallback(async (log: NutritionLogRecord) => {
    try {
      const updated = await updateNutritionLog(log.id, {
        calories: log.calories + 50,
        expected_version: log.version,
      });
      setNutritionLogs((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setSuccessMessage(`Updated "${updated.meal_name}".`);
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const removeNutrition = useCallback(async (id: string) => {
    try {
      await deleteNutritionLog(id);
      setNutritionLogs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted nutrition log.');
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const addPlan = useCallback(
    async (input: Parameters<typeof createWorkoutPlan>[0]) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createWorkoutPlan(
          input,
          makeIdempotencyKey('f02')
        );
        setWorkoutPlans((prev) => [created, ...prev]);
        setSuccessMessage(`Created workout plan "${created.plan_name}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
        return false;
      }
    },
    []
  );

  const applyLoad = useCallback(
    async (id: string, version: number, review: string) => {
      setErrorMessage(null);
      try {
        const updated = await applyReviewedLoad(id, version, review);
        setWorkoutPlans((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
        return true;
      } catch (error) {
        setErrorMessage(formatErrorMessage(error));
        return false;
      }
    },
    []
  );
  const togglePlanStatus = useCallback(async (plan: WorkoutPlanRecord) => {
    try {
      const updated = await updateWorkoutPlan(plan.id, {
        status: plan.status === 'active' ? 'paused' : 'active',
        expected_version: plan.version,
      });
      setWorkoutPlans((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setSuccessMessage(`Updated plan "${updated.plan_name}".`);
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const removePlan = useCallback(async (id: string) => {
    try {
      await deleteWorkoutPlan(id);
      setWorkoutPlans((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted workout plan.');
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const disconnectDevice = useCallback(async (job: WearableSyncJobRecord) => {
    try {
      await disconnectWearable(job.provider, job.device_id);
      setWearableJobs((prev) =>
        prev.filter(
          (item) =>
            item.device_id !== job.device_id || item.provider !== job.provider
        )
      );
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);
  const removeWearableJob = useCallback(async (id: string) => {
    try {
      await deleteWearableJob(id);
      setWearableJobs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted wearable sync job.');
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const addBiometric = useCallback(
    async (recordedDate: string, hrvMs: number) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createBiometricReadiness(
          {
            recorded_date: recordedDate,
            hrv_ms: hrvMs,
            resting_hr_bpm: 56,
            sleep_duration_min: 450,
          },
          makeIdempotencyKey('f04')
        );
        setBiometricRecords((prev) => [created, ...prev]);
        setSuccessMessage(
          `Recorded biometric readiness (${String(created.readiness_score)}).`
        );
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
      }
    },
    []
  );

  const bumpBiometricHrv = useCallback(
    async (rec: BiometricReadinessRecord) => {
      try {
        const updated = await updateBiometricReadiness(rec.id, {
          hrv_ms: rec.hrv_ms + 5,
          expected_version: rec.version,
        });
        setBiometricRecords((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
        setSuccessMessage('Updated biometric readiness entry.');
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
      }
    },
    []
  );

  const removeBiometric = useCallback(async (id: string) => {
    try {
      await deleteBiometricReadiness(id);
      setBiometricRecords((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted biometric record.');
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  const addPortal = useCallback(
    async (
      portalName: string,
      clientEmail: string,
      notes: string,
      scopes: string[]
    ) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createCoachPortal(
          {
            portal_name: portalName,
            client_email: clientEmail,
            coach_notes: notes,
            scopes,
          },
          makeIdempotencyKey('f05')
        );
        setCoachPortals((prev) => [created, ...prev]);
        setSuccessMessage(`Created coach portal "${created.portal_name}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
        return false;
      }
    },
    []
  );

  const changePortalStatus = useCallback(
    async (
      portal: CoachPortalRecord,
      status: 'active' | 'paused' | 'revoked'
    ) => {
      try {
        const updated = await updateCoachPortal(portal.id, {
          status,
          expected_version: portal.version,
        });
        setCoachPortals((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
        setSuccessMessage(`Updated portal "${updated.portal_name}".`);
      } catch (err) {
        setErrorMessage(formatErrorMessage(err));
      }
    },
    []
  );

  const shareWeek = useCallback(
    async (portal: CoachPortalRecord, scope: string | null) => {
      try {
        setErrorMessage(null);
        const updated = await sharePortalWeek(portal, scope);
        setCoachPortals((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      } catch (error) {
        setErrorMessage(formatErrorMessage(error));
      }
    },
    []
  );
  const removePortal = useCallback(async (id: string) => {
    try {
      await deleteCoachPortal(id);
      setCoachPortals((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted coach portal.');
    } catch (err) {
      setErrorMessage(formatErrorMessage(err));
    }
  }, []);

  return {
    activeTab,
    loading,
    errorMessage,
    successMessage,
    health,
    nutritionLogs,
    workoutPlans,
    wearableJobs,
    biometricRecords,
    coachPortals,
    lookupMealBarcode,
    estimateMealPhoto,
    findExercises,
    reviewLoad,
    selectTab,
    refresh,
    addNutrition,
    bumpNutritionCalories,
    removeNutrition,
    addPlan,
    applyLoad,
    togglePlanStatus,
    removePlan,

    disconnectDevice,
    removeWearableJob,
    addBiometric,
    bumpBiometricHrv,
    removeBiometric,
    addPortal,
    changePortalStatus,
    removePortal,
    shareWeek,
    readPortalWeek,
  };
}
