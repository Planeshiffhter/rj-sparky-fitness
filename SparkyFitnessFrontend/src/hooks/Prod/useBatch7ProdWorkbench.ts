import { useCallback, useEffect, useState } from 'react';
import {
  type Batch7HealthStatus,
  type F31ReleaseItem,
  type F32ExtensionItem,
  type F33I18nBundleItem,
  type F34PwaCursorItem,
  type F35AgentRunItem,
  batch7ProdApi,
} from '@/api/Prod/batch7ProdApi';

export type Batch7Tab = 'f31' | 'f32' | 'f33' | 'f34' | 'f35';

export function useBatch7ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch7Tab>('f31');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [degraded, setDegraded] = useState<boolean>(false);

  const [health, setHealth] = useState<Batch7HealthStatus[]>([]);
  const [releases, setReleases] = useState<F31ReleaseItem[]>([]);
  const [extensions, setExtensions] = useState<F32ExtensionItem[]>([]);
  const [i18nBundles, setI18nBundles] = useState<F33I18nBundleItem[]>([]);
  const [pwaCursors, setPwaCursors] = useState<F34PwaCursorItem[]>([]);
  const [agentRuns, setAgentRuns] = useState<F35AgentRunItem[]>([]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, r, e, i, p, a] = await Promise.all([
        batch7ProdApi.getHealth(),
        batch7ProdApi.listReleases(),
        batch7ProdApi.listExtensions(),
        batch7ProdApi.listI18nBundles(),
        batch7ProdApi.listPwaCursors(),
        batch7ProdApi.listAgentRuns(),
      ]);
      setHealth(h);
      setReleases(r.items);
      setExtensions(e.items);
      setI18nBundles(i.items);
      setPwaCursors(p.items);
      setAgentRuns(a.items);
      setDegraded(
        h.some((x) => x.degraded) ||
          Boolean(
            r.degraded_fallback_used ||
            e.degraded_fallback_used ||
            i.degraded_fallback_used ||
            p.degraded_fallback_used ||
            a.degraded_fallback_used
          )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load Batch 7 workbench'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      batch7ProdApi.getHealth(),
      batch7ProdApi.listReleases(),
      batch7ProdApi.listExtensions(),
      batch7ProdApi.listI18nBundles(),
      batch7ProdApi.listPwaCursors(),
      batch7ProdApi.listAgentRuns(),
    ])
      .then(([h, r, e, i, p, a]) => {
        if (!active) return;
        setHealth(h);
        setReleases(r.items);
        setExtensions(e.items);
        setI18nBundles(i.items);
        setPwaCursors(p.items);
        setAgentRuns(a.items);
        setDegraded(
          h.some((x) => x.degraded) ||
            Boolean(
              r.degraded_fallback_used ||
              e.degraded_fallback_used ||
              i.degraded_fallback_used ||
              p.degraded_fallback_used ||
              a.degraded_fallback_used
            )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load Batch 7 workbench'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createRelease = useCallback(
    async (releaseTag: string, chartVer: string, coldBootSec: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch7ProdApi.createRelease({
          release_tag: releaseTag,
          helm_chart_version: chartVer,
          cold_boot_sec: coldBootSec,
        });
        setSuccessMessage('Sovereign release reconciled.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to reconcile release'
        );
      }
    },
    [refreshAll]
  );

  const deleteRelease = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch7ProdApi.deleteRelease(id);
        setSuccessMessage('Release archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete release'
        );
      }
    },
    [refreshAll]
  );

  const createExtension = useCallback(
    async (pluginSlug: string, coldStartMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch7ProdApi.createExtension({
          plugin_slug: pluginSlug,
          capabilities: ['read:workouts', 'ui:widget'],
          cold_start_ms: coldStartMs,
        });
        setSuccessMessage('Sandboxed extension registered.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to register extension'
        );
      }
    },
    [refreshAll]
  );

  const deleteExtension = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch7ProdApi.deleteExtension(id);
        setSuccessMessage('Extension removed.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete extension'
        );
      }
    },
    [refreshAll]
  );

  const createI18nBundle = useCallback(
    async (localeCode: string, gzipBytes: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch7ProdApi.createI18nBundle({
          locale_code: localeCode,
          region_compliance_profile: 'gdpr',
          bundle_gzip_bytes: gzipBytes,
        });
        setSuccessMessage('i18n override bundle published.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to publish i18n bundle'
        );
      }
    },
    [refreshAll]
  );

  const deleteI18nBundle = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch7ProdApi.deleteI18nBundle(id);
        setSuccessMessage('i18n bundle deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete i18n bundle'
        );
      }
    },
    [refreshAll]
  );

  const createPwaCursor = useCallback(
    async (deviceKey: string, cursorToken: string, score: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch7ProdApi.createPwaCursor({
          device_key: deviceKey,
          cursor_token: cursorToken,
          pending_mutations: 0,
          lighthouse_pwa_score: score,
          push_endpoint: 'https://push.sparkyfitness.dev/sub/default',
        });
        setSuccessMessage('PWA sync cursor updated.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to update PWA cursor'
        );
      }
    },
    [refreshAll]
  );

  const deletePwaCursor = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch7ProdApi.deletePwaCursor(id);
        setSuccessMessage('PWA cursor deleted.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete PWA cursor'
        );
      }
    },
    [refreshAll]
  );

  const createAgentRun = useCallback(
    async (planKey: string, spinupMs: number) => {
      setError(null);
      setSuccessMessage(null);
      try {
        await batch7ProdApi.createAgentRun({
          plan_key: planKey,
          max_steps: 5,
          spinup_ms: spinupMs,
          steps: [
            { id: 'plan', action: 'analyze_recovery' },
            { id: 'act', action: 'adjust_volume', depends_on: ['plan'] },
          ],
        });
        setSuccessMessage('Autonomous agent run created.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to create agent run'
        );
      }
    },
    [refreshAll]
  );

  const deleteAgentRun = useCallback(
    async (id: string) => {
      setError(null);
      try {
        await batch7ProdApi.deleteAgentRun(id);
        setSuccessMessage('Agent run archived.');
        await refreshAll();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to delete agent run'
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
    releases,
    extensions,
    i18nBundles,
    pwaCursors,
    agentRuns,
    refreshAll,
    createRelease,
    deleteRelease,
    createExtension,
    deleteExtension,
    createI18nBundle,
    deleteI18nBundle,
    createPwaCursor,
    deletePwaCursor,
    createAgentRun,
    deleteAgentRun,
  };
}
