import { useCallback, useEffect, useState } from 'react';
import {
  type AiRoutingTraceRecord,
  Batch2ApiError,
  type Batch2HealthResponse,
  type HabitStreakRecord,
  type OfflineWorkoutSyncRecord,
  type RebacPolicyRecord,
  type ZkHealthVaultRecord,
  createAiRoutingTrace,
  createHabitStreak,
  createOfflineWorkout,
  checkRebacPolicy,
  createRebacPolicy,
  createVaultEntry,
  deleteAiRoutingTrace,
  deleteHabitStreak,
  deleteOfflineWorkout,
  deleteRebacPolicy,
  deleteVaultEntry,
  getF06Health,
  getF07Health,
  getF08Health,
  getF09Health,
  getF10Health,
  listAiRoutingTraces,
  listHabitStreaks,
  listOfflineWorkouts,
  listRebacPolicies,
  listVaultEntries,
  updateAiRoutingTrace,
  updateHabitStreak,
  updateOfflineWorkout,
  updateRebacPolicy,
  updateVaultEntry,
} from '@/api/Prod/batch2ProdApi';

export type Batch2TabId = 'f06' | 'f07' | 'f08' | 'f09' | 'f10';

function makeKey(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatErr(err: unknown): string {
  if (err instanceof Batch2ApiError) {
    return `${err.code} (${String(err.status)}): ${err.message}`;
  }
  return err instanceof Error ? err.message : 'Unexpected error occurred.';
}

export function useBatch2ProdWorkbench(initialTab: Batch2TabId = 'f06') {
  const [activeTab, setActiveTab] = useState<Batch2TabId>(initialTab);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [health, setHealth] = useState<Batch2HealthResponse | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [streaks, setStreaks] = useState<HabitStreakRecord[]>([]);
  const [offlineJobs, setOfflineJobs] = useState<OfflineWorkoutSyncRecord[]>(
    []
  );
  const [vaultEntries, setVaultEntries] = useState<ZkHealthVaultRecord[]>([]);
  const [rebacPolicies, setRebacPolicies] = useState<RebacPolicyRecord[]>([]);
  const [aiTraces, setAiTraces] = useState<AiRoutingTraceRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        if (activeTab === 'f06') {
          const [h, items] = await Promise.all([
            getF06Health(),
            listHabitStreaks(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setStreaks(items);
          }
        } else if (activeTab === 'f07') {
          const [h, items] = await Promise.all([
            getF07Health(),
            listOfflineWorkouts(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setOfflineJobs(items);
          }
        } else if (activeTab === 'f08') {
          const [h, items] = await Promise.all([
            getF08Health(),
            listVaultEntries(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setVaultEntries(items);
          }
        } else if (activeTab === 'f09') {
          const [h, items] = await Promise.all([
            getF09Health(),
            listRebacPolicies(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setRebacPolicies(items);
          }
        } else {
          const [h, items] = await Promise.all([
            getF10Health(),
            listAiRoutingTraces(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setAiTraces(items);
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

  const selectTab = useCallback((tab: Batch2TabId) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setActiveTab(tab);
  }, []);

  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  const addStreak = useCallback(
    async (habitName: string, currentStreak: number) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createHabitStreak(
          { habit_name: habitName, current_streak: currentStreak },
          makeKey('f06')
        );
        setStreaks((prev) => [created, ...prev]);
        setSuccessMessage(`Added habit streak "${created.habit_name}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const incrementStreak = useCallback(async (row: HabitStreakRecord) => {
    try {
      const updated = await updateHabitStreak(row.id, {
        current_streak: row.current_streak + 1,
        expected_version: row.version,
      });
      setStreaks((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage(`Updated "${updated.habit_name}".`);
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeStreak = useCallback(async (id: string) => {
    try {
      await deleteHabitStreak(id);
      setStreaks((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted habit streak.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addOfflineJob = useCallback(
    async (deviceId: string, workoutTitle: string) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createOfflineWorkout(
          {
            device_id: deviceId,
            workout_title: workoutTitle,
            offline_recorded_at: new Date().toISOString(),
          },
          makeKey('f07')
        );
        setOfflineJobs((prev) => [created, ...prev]);
        setSuccessMessage(`Queued offline workout "${created.workout_title}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const markOfflineSynced = useCallback(
    async (row: OfflineWorkoutSyncRecord) => {
      try {
        const updated = await updateOfflineWorkout(row.id, {
          sync_status: 'synced',
          expected_version: row.version,
        });
        setOfflineJobs((prev) =>
          prev.map((x) => (x.id === updated.id ? updated : x))
        );
        setSuccessMessage('Marked offline workout synced.');
      } catch (err) {
        setErrorMessage(formatErr(err));
      }
    },
    []
  );

  const removeOfflineJob = useCallback(async (id: string) => {
    try {
      await deleteOfflineWorkout(id);
      setOfflineJobs((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted offline workout job.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addVaultEntry = useCallback(
    async (vaultLabel: string, secretPayload: string) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createVaultEntry(
          { vault_label: vaultLabel, secret_payload: secretPayload },
          makeKey('f08')
        );
        setVaultEntries((prev) => [created, ...prev]);
        setSuccessMessage(`Sealed vault entry "${created.vault_label}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const rotateVaultEntry = useCallback(async (row: ZkHealthVaultRecord) => {
    try {
      const updated = await updateVaultEntry(row.id, {
        status: 'rotated',
        expected_version: row.version,
      });
      setVaultEntries((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage(`Rotated vault entry "${updated.vault_label}".`);
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeVaultEntry = useCallback(async (id: string) => {
    try {
      await deleteVaultEntry(id);
      setVaultEntries((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted vault entry.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addRebacPolicy = useCallback(
    async (
      objectId: string,
      relation: string,
      subjectId: string,
      objectType: string,
      effect: 'allow' | 'deny'
    ) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createRebacPolicy(
          {
            object_type: objectType,
            object_id: objectId,
            relation,
            subject_id: subjectId,
            effect,
          },
          makeKey('f09')
        );
        setRebacPolicies((prev) => [created, ...prev]);
        setSuccessMessage('Created ReBAC policy tuple.');
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const revokeRebacPolicy = useCallback(async (row: RebacPolicyRecord) => {
    try {
      const updated = await updateRebacPolicy(row.id, {
        status: 'inactive',
        expected_version: row.version,
      });
      setRebacPolicies((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Revoked ReBAC policy tuple.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeRebacPolicy = useCallback(async (id: string) => {
    try {
      await deleteRebacPolicy(id);
      setRebacPolicies((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted ReBAC policy tuple.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addAiTrace = useCallback(
    async (taskType: string, promptText: string, budget: number) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createAiRoutingTrace(
          {
            task_type: taskType,
            prompt: promptText,
            max_cost_microusd: budget,
            latency_budget_ms: 2500,
          },
          makeKey('f10')
        );
        setAiTraces((prev) => [created, ...prev]);
        setSuccessMessage(
          created.status === 'completed'
            ? 'Response received.'
            : created.status === 'blocked'
              ? 'The policy or cost limit blocked this request.'
              : 'No confirmed response from the provider.'
        );
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const reviewAiTrace = useCallback(async (row: AiRoutingTraceRecord) => {
    try {
      const updated = await updateAiRoutingTrace(row.id, {
        reviewed: true,
        expected_version: row.version,
      });
      setAiTraces((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Review saved.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeAiTrace = useCallback(async (id: string) => {
    try {
      await deleteAiRoutingTrace(id);
      setAiTraces((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted AI routing trace.');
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
    streaks,
    offlineJobs,
    vaultEntries,
    rebacPolicies,
    aiTraces,
    selectTab,
    refresh,
    addStreak,
    incrementStreak,
    removeStreak,
    addOfflineJob,
    markOfflineSynced,
    removeOfflineJob,
    addVaultEntry,
    rotateVaultEntry,
    removeVaultEntry,
    checkAccess: async (row: RebacPolicyRecord) => {
      setSuccessMessage(null);
      setErrorMessage(null);
      try {
        const result = await checkRebacPolicy({
          object_type: row.object_type,
          object_id: row.object_id,
          relation: row.relation,
          subject_id: row.subject_id,
        });
        setSuccessMessage(
          result.allowed === true ? 'Access allowed' : 'Access denied'
        );
      } catch (err) {
        setErrorMessage(formatErr(err));
      }
    },
    addRebacPolicy,
    revokeRebacPolicy,
    removeRebacPolicy,
    addAiTrace,
    reviewAiTrace,
    removeAiTrace,
  };
}
