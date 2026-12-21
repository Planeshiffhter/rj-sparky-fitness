import React, { useState } from 'react';
import {
  type Batch7Tab,
  useBatch7ProdWorkbench,
} from '@/hooks/Prod/useBatch7ProdWorkbench';

const TABS: { id: Batch7Tab; label: string }[] = [
  { id: 'f31', label: 'F31 Sovereign Deploy' },
  { id: 'f32', label: 'F32 Plugin Runtime' },
  { id: 'f33', label: 'F33 i18n & RTL' },
  { id: 'f34', label: 'F34 Offline PWA' },
  { id: 'f35', label: 'F35 Autonomous Agent' },
];

const Batch7ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch7ProdWorkbench();

  const [releaseTag, setReleaseTag] = useState('v2.4.0-sovereign');
  const [chartVer, setChartVer] = useState('2.4.0');
  const [coldBootSec, setColdBootSec] = useState(48);
  const [pluginSlug, setPluginSlug] = useState('strava-power-curve-hook');
  const [coldStartMs, setColdStartMs] = useState(11);
  const [localeCode, setLocaleCode] = useState('ar-SA');
  const [gzipBytes, setGzipBytes] = useState(8192);
  const [deviceKey, setDeviceKey] = useState('ios-pwa-001');
  const [cursorToken, setCursorToken] = useState('cursor-seq-42');
  const [pwaScore, setPwaScore] = useState(98);
  const [planKey, setPlanKey] = useState('hypertrophy-deload-optimizer');
  const [spinupMs, setSpinupMs] = useState(620);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 7 (R14-F31..R14-F35)
          </h1>
          <p className="text-sm text-muted-foreground">
            Air-Gapped Sovereign Deploy, Sandboxed Plugin Runtime, i18n/RTL
            Compliance, Offline PWA Sync, and Autonomous Agent v2
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            role="status"
            className="rounded px-3 py-1 text-xs font-semibold"
          >
            {wb.degraded ? 'Status: Degraded' : 'Status: Healthy'}
          </span>
          <button
            type="button"
            onClick={() => void wb.refreshAll()}
            className="rounded border px-3 py-1 text-sm"
          >
            Refresh
          </button>
        </div>
      </header>

      {wb.loading && (
        <div role="status" aria-live="polite" className="rounded border p-4">
          Loading Batch 7 production telemetry...
        </div>
      )}

      {wb.error && (
        <div
          role="alert"
          className="rounded border border-red-400 bg-red-50 p-3 text-sm text-red-800"
        >
          {wb.error}
        </div>
      )}

      {wb.successMessage && (
        <div
          role="status"
          className="rounded border border-green-400 bg-green-50 p-3 text-sm text-green-800"
        >
          {wb.successMessage}
        </div>
      )}

      <nav aria-label="Batch 7 Features" className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={wb.activeTab === tab.id}
            onClick={() => wb.setActiveTab(tab.id)}
            className={`rounded border px-3 py-1.5 text-sm font-medium ${
              wb.activeTab === tab.id
                ? 'bg-primary text-primary-foreground'
                : ''
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {wb.activeTab === 'f31' && (
        <section aria-label="F31 Sovereign Deploy" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createRelease(releaseTag, chartVer, coldBootSec);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Release Tag"
              value={releaseTag}
              onChange={(e) => setReleaseTag(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Helm Chart Version"
              value={chartVer}
              onChange={(e) => setChartVer(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Cold Boot Seconds"
              type="number"
              value={coldBootSec}
              onChange={(e) => setColdBootSec(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Reconcile Release
            </button>
          </form>

          {wb.releases.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sovereign releases reconciled yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.releases.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {r.release_tag} (chart {r.helm_chart_version},{' '}
                    {r.cold_boot_sec}s, {r.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteRelease(r.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f32' && (
        <section aria-label="F32 Plugin Runtime" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createExtension(pluginSlug, coldStartMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Plugin Slug"
              value={pluginSlug}
              onChange={(e) => setPluginSlug(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Cold Start ms"
              type="number"
              value={coldStartMs}
              onChange={(e) => setColdStartMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Install Extension
            </button>
          </form>

          {wb.extensions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sandboxed extensions installed yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.extensions.map((ext) => (
                <li
                  key={ext.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {ext.plugin_slug} ({ext.cold_start_ms}ms, {ext.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteExtension(ext.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f33' && (
        <section aria-label="F33 i18n Compliance" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createI18nBundle(localeCode, gzipBytes);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Locale Code"
              value={localeCode}
              onChange={(e) => setLocaleCode(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Bundle Gzip Bytes"
              type="number"
              value={gzipBytes}
              onChange={(e) => setGzipBytes(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Publish Bundle
            </button>
          </form>

          {wb.i18nBundles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No i18n override bundles published yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.i18nBundles.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {b.locale_code} ({b.direction}, {b.bundle_gzip_bytes}B,{' '}
                    {b.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteI18nBundle(b.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f34' && (
        <section aria-label="F34 Offline PWA" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createPwaCursor(deviceKey, cursorToken, pwaScore);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Device Key"
              value={deviceKey}
              onChange={(e) => setDeviceKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Cursor Token"
              value={cursorToken}
              onChange={(e) => setCursorToken(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Lighthouse PWA Score"
              type="number"
              min={0}
              max={100}
              value={pwaScore}
              onChange={(e) => setPwaScore(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Sync Cursor
            </button>
          </form>

          {wb.pwaCursors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No PWA sync cursors registered yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.pwaCursors.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {c.device_key} (PWA {c.lighthouse_pwa_score}, {c.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deletePwaCursor(c.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f35' && (
        <section aria-label="F35 Autonomous Agent" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createAgentRun(planKey, spinupMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Plan Key"
              value={planKey}
              onChange={(e) => setPlanKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Spin-up ms"
              type="number"
              value={spinupMs}
              onChange={(e) => setSpinupMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Launch Agent Run
            </button>
          </form>

          {wb.agentRuns.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No autonomous agent runs created yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.agentRuns.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {a.plan_key} (max {a.max_steps} steps, {a.spinup_ms}ms,{' '}
                    {a.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteAgentRun(a.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
};

export default Batch7ProdWorkbenchPage;
