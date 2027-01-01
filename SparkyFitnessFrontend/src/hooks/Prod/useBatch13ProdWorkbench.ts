import { useCallback, useEffect, useState } from 'react';
import {
  type Batch13HealthStatus,
  type F61ClientProgressPackItem,
  type F62HrisSsoItem,
  type F63WellnessStipendItem,
  type F64PtWebrtcItem,
  type F65CircadianSleepItem,
  batch13ProdApi,
} from '@/api/Prod/batch13ProdApi';

export type Batch13Tab = 'f61' | 'f62' | 'f63' | 'f64' | 'f65';

export function useBatch13ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch13Tab>('f61');
  const [loading, setLoading] = useState<boolean>(true);
  const [degraded, setDegraded] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [health, setHealth] = useState<Batch13HealthStatus[]>([]);
  const [clientPacks, setClientPacks] = useState<F61ClientProgressPackItem[]>(
    []
  );
  const [hrisSyncs, setHrisSyncs] = useState<F62HrisSsoItem[]>([]);
  const [stipendRedemptions, setStipendRedemptions] = useState<
    F63WellnessStipendItem[]
  >([]);
  const [webrtcSessions, setWebrtcSessions] = useState<F64PtWebrtcItem[]>([]);
  const [circadianPlans, setCircadianPlans] = useState<F65CircadianSleepItem[]>(
    []
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, f61, f62, f63, f64, f65] = await Promise.all([
        batch13ProdApi.getHealth(),
        batch13ProdApi.listClientPacks(),
        batch13ProdApi.listHrisSyncs(),
        batch13ProdApi.listStipendRedemptions(),
        batch13ProdApi.listWebrtcSessions(),
        batch13ProdApi.listCircadianPlans(),
      ]);
      setHealth(h);
      setClientPacks(f61.items);
      setHrisSyncs(f62.items);
      setStipendRedemptions(f63.items);
      setWebrtcSessions(f64.items);
      setCircadianPlans(f65.items);
      const anyDegraded =
        h.some((item) => item.degraded) ||
        Boolean(f61.degraded_fallback_used) ||
        Boolean(f62.degraded_fallback_used) ||
        Boolean(f63.degraded_fallback_used) ||
        Boolean(f64.degraded_fallback_used) ||
        Boolean(f65.degraded_fallback_used);
      setDegraded(anyDegraded);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 13 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [h, f61, f62, f63, f64, f65] = await Promise.all([
          batch13ProdApi.getHealth(),
          batch13ProdApi.listClientPacks(),
          batch13ProdApi.listHrisSyncs(),
          batch13ProdApi.listStipendRedemptions(),
          batch13ProdApi.listWebrtcSessions(),
          batch13ProdApi.listCircadianPlans(),
        ]);
        if (!active) return;
        setHealth(h);
        setClientPacks(f61.items);
        setHrisSyncs(f62.items);
        setStipendRedemptions(f63.items);
        setWebrtcSessions(f64.items);
        setCircadianPlans(f65.items);
        const anyDegraded =
          h.some((item) => item.degraded) ||
          Boolean(f61.degraded_fallback_used) ||
          Boolean(f62.degraded_fallback_used) ||
          Boolean(f63.degraded_fallback_used) ||
          Boolean(f64.degraded_fallback_used) ||
          Boolean(f65.degraded_fallback_used);
        setDegraded(anyDegraded);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 13 workbench'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const createClientPack = useCallback(
    async (clientLabel: string, whiteLabelBrand: string) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch13ProdApi.createClientPack({
          client_label: clientLabel,
          template_id: 'r01_deterministic_v1',
          coach_weekly_use_pct: 94,
          white_label_brand: whiteLabelBrand,
          r38_narrative_enabled: true,
          coach_token_scoped: true,
        });
        setClientPacks((prev) => [res.item, ...prev]);
        setSuccessMessage('Created branded client progress PDF pack');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteClientPack = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch13ProdApi.deleteClientPack(id);
      setClientPacks((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted client progress PDF pack');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createHrisSync = useCallback(
    async (
      hrisProvider: 'workday' | 'okta' | 'bamboohr',
      syncedMemberCount: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch13ProdApi.createHrisSync({
          hris_provider: hrisProvider,
          protocol_mode: 'scim_2_0',
          synced_member_count: syncedMemberCount,
          onboarding_minutes: 9.5,
          pii_minimized: true,
          connector_retry_count: 0,
        });
        setHrisSyncs((prev) => [res.item, ...prev]);
        setSuccessMessage('Synced HRIS/SSO directory roster');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteHrisSync = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch13ProdApi.deleteHrisSync(id);
      setHrisSyncs((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted HRIS/SSO sync record');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createStipendRedemption = useCallback(
    async (
      rewardChannel: 'gift_card' | 'hsa' | 'gear_stipend',
      gmvCents: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch13ProdApi.createStipendRedemption({
          reward_channel: rewardChannel,
          points_redeemed: 1000,
          gmv_cents: gmvCents,
          reward_redemption_pct: 74,
          wearable_verified: true,
          fraud_check_passed: true,
        });
        setStipendRedemptions((prev) => [res.item, ...prev]);
        setSuccessMessage('Redeemed verified wellness stipend reward');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteStipendRedemption = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch13ProdApi.deleteStipendRedemption(id);
      setStipendRedemptions((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted stipend redemption record');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createWebrtcSession = useCallback(
    async (roomCode: string, bandwidthKbps: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch13ProdApi.createWebrtcSession({
          room_code: roomCode,
          bandwidth_kbps: bandwidthKbps,
          coach_adoption_pct: 45,
          e2ee_consent_granted: true,
          r38_notes_enabled: true,
        });
        setWebrtcSessions((prev) => [res.item, ...prev]);
        setSuccessMessage('Created E2EE WebRTC PT check-in room');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteWebrtcSession = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch13ProdApi.deleteWebrtcSession(id);
      setWebrtcSessions((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted WebRTC PT check-in session');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const createCircadianPlan = useCallback(
    async (
      scheduleMode: 'standard' | 'shift_work' | 'jet_lag',
      avgSleepGainMinutes: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        const res = await batch13ProdApi.createCircadianPlan({
          schedule_mode: scheduleMode,
          timezone_shift_hours: 6,
          avg_sleep_gain_minutes: avgSleepGainMinutes,
          light_exposure_window: '07:00-08:30',
          local_telemetry_only: true,
          trend_over_absolute: true,
        });
        setCircadianPlans((prev) => [res.item, ...prev]);
        setSuccessMessage('Created circadian sleep optimization plan');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Create failed');
      }
    },
    []
  );

  const deleteCircadianPlan = useCallback(async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    try {
      await batch13ProdApi.deleteCircadianPlan(id);
      setCircadianPlans((prev) => prev.filter((item) => item.id !== id));
      setSuccessMessage('Deleted circadian sleep plan');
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
    clientPacks,
    hrisSyncs,
    stipendRedemptions,
    webrtcSessions,
    circadianPlans,
    refreshAll,
    createClientPack,
    deleteClientPack,
    createHrisSync,
    deleteHrisSync,
    createStipendRedemption,
    deleteStipendRedemption,
    createWebrtcSession,
    deleteWebrtcSession,
    createCircadianPlan,
    deleteCircadianPlan,
  };
}
