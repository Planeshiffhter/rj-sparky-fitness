import { useCallback, useEffect, useState } from 'react';
import {
  type Batch12HealthStatus,
  type F56CgmBiomarkerItem,
  type F57VoiceGymItem,
  type F58BarbellFormItem,
  type F59CbtHabitItem,
  type F60FamilyPodItem,
  batch12ProdApi,
} from '@/api/Prod/batch12ProdApi';

export type Batch12Tab = 'f56' | 'f57' | 'f58' | 'f59' | 'f60';

export function useBatch12ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch12Tab>('f56');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch12HealthStatus[]>([]);
  const [cgmOverlays, setCgmOverlays] = useState<F56CgmBiomarkerItem[]>([]);
  const [voiceSessions, setVoiceSessions] = useState<F57VoiceGymItem[]>([]);
  const [barbellSessions, setBarbellSessions] = useState<F58BarbellFormItem[]>(
    []
  );
  const [cbtHabits, setCbtHabits] = useState<F59CbtHabitItem[]>([]);
  const [familyPods, setFamilyPods] = useState<F60FamilyPodItem[]>([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f56, f57, f58, f59, f60] = await Promise.all([
        batch12ProdApi.getHealth(),
        batch12ProdApi.listCgmOverlays(),
        batch12ProdApi.listVoiceSessions(),
        batch12ProdApi.listBarbellSessions(),
        batch12ProdApi.listCbtHabits(),
        batch12ProdApi.listFamilyPods(),
      ]);
      setHealth(h);
      setCgmOverlays(f56.items);
      setVoiceSessions(f57.items);
      setBarbellSessions(f58.items);
      setCbtHabits(f59.items);
      setFamilyPods(f60.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f56.degraded_fallback_used) ||
        Boolean(f57.degraded_fallback_used) ||
        Boolean(f58.degraded_fallback_used) ||
        Boolean(f59.degraded_fallback_used) ||
        Boolean(f60.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 12 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f56, f57, f58, f59, f60] = await Promise.all([
          batch12ProdApi.getHealth(),
          batch12ProdApi.listCgmOverlays(),
          batch12ProdApi.listVoiceSessions(),
          batch12ProdApi.listBarbellSessions(),
          batch12ProdApi.listCbtHabits(),
          batch12ProdApi.listFamilyPods(),
        ]);
        if (!active) return;
        setHealth(h);
        setCgmOverlays(f56.items);
        setVoiceSessions(f57.items);
        setBarbellSessions(f58.items);
        setCbtHabits(f59.items);
        setFamilyPods(f60.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f56.degraded_fallback_used) ||
          Boolean(f57.degraded_fallback_used) ||
          Boolean(f58.degraded_fallback_used) ||
          Boolean(f59.degraded_fallback_used) ||
          Boolean(f60.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 12 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createCgmOverlay = useCallback(
    async (
      sensorSource: 'dexcom' | 'libre' | 'r34_lab_pdf',
      avgGlucose: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch12ProdApi.createCgmOverlay({
          sensor_source: sensorSource,
          avg_glucose_mg_dl: avgGlucose,
          time_in_range_pct: 94,
          lab_upload_conv_pct: 52,
          e2ee_cipher_algo: 'AES-256-GCM',
          ciphertext_b64: 'ZW5jcnlwdGVkLWNnbS1sYWI=',
          iv_b64: 'MTIzNDU2Nzg5MDEy',
        });
        setCgmOverlays((prev) => [res.item, ...prev]);
        setSuccessMessage('Created E2EE CGM biomarker overlay');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteCgmOverlay = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch12ProdApi.deleteCgmOverlay(id);
      setCgmOverlays((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted CGM biomarker overlay');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createVoiceSession = useCallback(
    async (exerciseName: string, reps: number, weightKg: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch12ProdApi.createVoiceSession({
          locale_code: 'en-US',
          exercise_name: exerciseName,
          logged_reps: reps,
          logged_weight_kg: weightKg,
          voice_log_latency_ms: 420,
          vad_noise_gate_enabled: true,
          ephemeral_audio_purged: true,
        });
        setVoiceSessions((prev) => [res.item, ...prev]);
        setSuccessMessage('Logged hands-free voice gym set');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteVoiceSession = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch12ProdApi.deleteVoiceSession(id);
      setVoiceSessions((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted voice gym session');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createBarbellSession = useCallback(
    async (liftType: 'squat' | 'bench' | 'deadlift' | 'overhead_press') => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch12ProdApi.createBarbellSession({
          lift_type: liftType,
          mean_bar_velocity_mps: 0.72,
          bar_path_deviation_mm: 11.4,
          tracking_fps: 30,
          framing_confidence_pct: 91,
          on_device_only: true,
        });
        setBarbellSessions((prev) => [res.item, ...prev]);
        setSuccessMessage('Analyzed on-device barbell form session');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteBarbellSession = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch12ProdApi.deleteBarbellSession(id);
      setBarbellSessions((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted barbell form session');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createCbtHabit = useCallback(async (cueLabel: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await batch12ProdApi.createCbtHabit({
        habit_cue_label: cueLabel,
        tone_variant: 'empathetic_coach',
        journal_e2ee_encrypted: true,
        weekend_binge_reduction_pct: 34,
      });
      setCbtHabits((prev) => [res.item, ...prev]);
      setSuccessMessage('Created CBT habit-loop micro-coach');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }, []);

  const deleteCbtHabit = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch12ProdApi.deleteCbtHabit(id);
      setCbtHabits((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted CBT habit loop');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createFamilyPod = useCallback(
    async (podName: string, memberCount: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch12ProdApi.createFamilyPod({
          pod_name: podName,
          member_count: memberCount,
          avg_members_per_pod: 3.1,
          hide_weight_default: true,
          per_metric_acl_enabled: true,
        });
        setFamilyPods((prev) => [res.item, ...prev]);
        setSuccessMessage('Created family accountability pod');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteFamilyPod = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch12ProdApi.deleteFamilyPod(id);
      setFamilyPods((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted family accountability pod');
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
    cgmOverlays,
    voiceSessions,
    barbellSessions,
    cbtHabits,
    familyPods,
    refreshAll,
    createCgmOverlay,
    deleteCgmOverlay,
    createVoiceSession,
    deleteVoiceSession,
    createBarbellSession,
    deleteBarbellSession,
    createCbtHabit,
    deleteCbtHabit,
    createFamilyPod,
    deleteFamilyPod,
  };
}
