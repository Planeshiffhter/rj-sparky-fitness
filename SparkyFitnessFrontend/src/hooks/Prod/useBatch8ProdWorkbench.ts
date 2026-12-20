import { useCallback, useEffect, useState } from 'react';
import {
  type Batch8HealthStatus,
  type F36RegionalShardItem,
  type F37FederationLinkItem,
  type F38WebProfileItem,
  type F39DesktopSessionItem,
  type F40PlatformBindingItem,
  batch8ProdApi,
} from '@/api/Prod/batch8ProdApi';

export type Batch8Tab = 'f36' | 'f37' | 'f38' | 'f39' | 'f40';

export function useBatch8ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch8Tab>('f36');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [degraded, setDegraded] = useState<boolean>(false);

  const [health, setHealth] = useState<Batch8HealthStatus[]>([]);
  const [shards, setShards] = useState<F36RegionalShardItem[]>([]);
  const [federationLinks, setFederationLinks] = useState<
    F37FederationLinkItem[]
  >([]);
  const [webProfiles, setWebProfiles] = useState<F38WebProfileItem[]>([]);
  const [desktopSessions, setDesktopSessions] = useState<
    F39DesktopSessionItem[]
  >([]);
  const [platformBindings, setPlatformBindings] = useState<
    F40PlatformBindingItem[]
  >([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, s, f, w, d, p] = await Promise.all([
        batch8ProdApi.getHealth(),
        batch8ProdApi.listShards(),
        batch8ProdApi.listFederationLinks(),
        batch8ProdApi.listWebProfiles(),
        batch8ProdApi.listDesktopSessions(),
        batch8ProdApi.listPlatformBindings(),
      ]);
      setHealth(h);
      setShards(s.items);
      setFederationLinks(f.items);
      setWebProfiles(w.items);
      setDesktopSessions(d.items);
      setPlatformBindings(p.items);
      setDegraded(
        h.some((x) => x.degraded) ||
          Boolean(
            s.degraded_fallback_used ||
            f.degraded_fallback_used ||
            w.degraded_fallback_used ||
            d.degraded_fallback_used ||
            p.degraded_fallback_used
          )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 8 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      batch8ProdApi.getHealth(),
      batch8ProdApi.listShards(),
      batch8ProdApi.listFederationLinks(),
      batch8ProdApi.listWebProfiles(),
      batch8ProdApi.listDesktopSessions(),
      batch8ProdApi.listPlatformBindings(),
    ])
      .then(([h, s, f, w, d, p]) => {
        if (!active) return;
        setHealth(h);
        setShards(s.items);
        setFederationLinks(f.items);
        setWebProfiles(w.items);
        setDesktopSessions(d.items);
        setPlatformBindings(p.items);
        setDegraded(
          h.some((x) => x.degraded) ||
            Boolean(
              s.degraded_fallback_used ||
              f.degraded_fallback_used ||
              w.degraded_fallback_used ||
              d.degraded_fallback_used ||
              p.degraded_fallback_used
            )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 8 workbench'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createShard = useCallback(
    async (homeRegion: string, geoDnsTarget: string, edgeTtfbMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch8ProdApi.createShard({
          home_region: homeRegion,
          replica_regions: ['us-east-1', 'eu-central-1'],
          geo_dns_target: geoDnsTarget,
          edge_ttfb_ms: edgeTtfbMs,
        });
        setSuccessMessage('Regional shard registered.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to create regional shard'
        );
      }
    },
    [refreshAll]
  );

  const deleteShard = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch8ProdApi.deleteShard(id);
        setSuccessMessage('Regional shard removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete regional shard'
        );
      }
    },
    [refreshAll]
  );

  const createFederationLink = useCallback(
    async (partnerSlug: string, negotiationMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch8ProdApi.createFederationLink({
          partner_org_slug: partnerSlug,
          capabilities: ['read_anonymized_metrics', 'share_workout_templates'],
          negotiation_ms: negotiationMs,
        });
        setSuccessMessage('Federation link established.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to create federation link'
        );
      }
    },
    [refreshAll]
  );

  const deleteFederationLink = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch8ProdApi.deleteFederationLink(id);
        setSuccessMessage('Federation link revoked.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to revoke federation link'
        );
      }
    },
    [refreshAll]
  );

  const createWebProfile = useCallback(
    async (workspaceSlug: string, onboardingSec: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch8ProdApi.createWebProfile({
          workspace_slug: workspaceSlug,
          sso_mode: 'oidc',
          onboarding_sec: onboardingSec,
          enabled_routes: ['/dashboard', '/nutrition', '/workouts', '/privacy'],
        });
        setSuccessMessage('Standalone web profile provisioned.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to provision web profile'
        );
      }
    },
    [refreshAll]
  );

  const deleteWebProfile = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch8ProdApi.deleteWebProfile(id);
        setSuccessMessage('Web profile removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete web profile'
        );
      }
    },
    [refreshAll]
  );

  const createDesktopSession = useCallback(
    async (
      deviceId: string,
      osPlatform: 'windows' | 'macos' | 'linux',
      syncLatencyMs: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch8ProdApi.createDesktopSession({
          device_identifier: deviceId,
          os_platform: osPlatform,
          airgapped_mode: false,
          sync_latency_ms: syncLatencyMs,
        });
        setSuccessMessage('Desktop sync session recorded.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to record desktop session'
        );
      }
    },
    [refreshAll]
  );

  const deleteDesktopSession = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch8ProdApi.deleteDesktopSession(id);
        setSuccessMessage('Desktop session archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to delete desktop session'
        );
      }
    },
    [refreshAll]
  );

  const createPlatformBinding = useCallback(
    async (
      track: 'health_hipaa_vpc' | 'talent_bridge' | 'standalone_only',
      bootstrapMs: number
    ) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch8ProdApi.createPlatformBinding({
          platform_track: track,
          sdk_version: '1.0.0',
          participating_repos: ['R14', 'R34', 'R37'],
          workflow_steps: [
            { id: 'ingest', action: 'r14_sync' },
            { id: 'ocr', action: 'r34_lab_ocr', depends_on: ['ingest'] },
          ],
          standalone_guaranteed: true,
          bootstrap_ms: bootstrapMs,
        });
        setSuccessMessage('Platform integration binding saved.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to create platform binding'
        );
      }
    },
    [refreshAll]
  );

  const deletePlatformBinding = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch8ProdApi.deletePlatformBinding(id);
        setSuccessMessage('Platform binding removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to delete platform binding'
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
    shards,
    federationLinks,
    webProfiles,
    desktopSessions,
    platformBindings,
    refreshAll,
    createShard,
    deleteShard,
    createFederationLink,
    deleteFederationLink,
    createWebProfile,
    deleteWebProfile,
    createDesktopSession,
    deleteDesktopSession,
    createPlatformBinding,
    deletePlatformBinding,
  };
}
