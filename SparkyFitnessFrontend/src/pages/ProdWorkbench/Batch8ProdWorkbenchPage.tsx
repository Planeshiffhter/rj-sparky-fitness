import React, { useState } from 'react';
import {
  type Batch8Tab,
  useBatch8ProdWorkbench,
} from '@/hooks/Prod/useBatch8ProdWorkbench';

const TABS: { id: Batch8Tab; label: string }[] = [
  { id: 'f36', label: 'F36 Multi-Region' },
  { id: 'f37', label: 'F37 Federation' },
  { id: 'f38', label: 'F38 Standalone Web' },
  { id: 'f39', label: 'F39 Desktop App' },
  { id: 'f40', label: 'F40 Platform SDK' },
];

const Batch8ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch8ProdWorkbench();

  const [homeRegion, setHomeRegion] = useState('eu-central-1');
  const [geoDnsTarget, setGeoDnsTarget] = useState(
    'eu-central.sparkyfitness.dev'
  );
  const [edgeTtfbMs, setEdgeTtfbMs] = useState(38);
  const [partnerSlug, setPartnerSlug] = useState('vitatalent-clinic-eu');
  const [negotiationMs, setNegotiationMs] = useState(19);
  const [workspaceSlug, setWorkspaceSlug] = useState('sparky-pro-studio');
  const [onboardingSec, setOnboardingSec] = useState(55);
  const [deviceId, setDeviceId] = useState('tauri-macbook-pro-01');
  const [osPlatform, setOsPlatform] = useState<'windows' | 'macos' | 'linux'>(
    'macos'
  );
  const [syncLatencyMs, setSyncLatencyMs] = useState(88);
  const [platformTrack, setPlatformTrack] = useState<
    'health_hipaa_vpc' | 'talent_bridge' | 'standalone_only'
  >('health_hipaa_vpc');
  const [bootstrapMs, setBootstrapMs] = useState(145);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 8 (R14-F36..R14-F40)
          </h1>
          <p className="text-sm text-muted-foreground">
            Multi-Region Geo-Replication, Cross-Org Federation, Standalone Web,
            Native Desktop Sync, and P7 Platform SDK Integration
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
          Loading Batch 8 production telemetry...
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

      <nav aria-label="Batch 8 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f36' && (
        <section aria-label="F36 Multi-Region" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createShard(homeRegion, geoDnsTarget, edgeTtfbMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Home Region"
              value={homeRegion}
              onChange={(e) => setHomeRegion(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Geo DNS Target"
              value={geoDnsTarget}
              onChange={(e) => setGeoDnsTarget(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Edge TTFB ms"
              type="number"
              value={edgeTtfbMs}
              onChange={(e) => setEdgeTtfbMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Register Shard
            </button>
          </form>

          {wb.shards.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No regional shards registered yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.shards.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {s.home_region} ({s.geo_dns_target}, {s.edge_ttfb_ms}ms,{' '}
                    {s.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteShard(s.id)}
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

      {wb.activeTab === 'f37' && (
        <section aria-label="F37 Federation" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createFederationLink(partnerSlug, negotiationMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Partner Org Slug"
              value={partnerSlug}
              onChange={(e) => setPartnerSlug(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Negotiation ms"
              type="number"
              value={negotiationMs}
              onChange={(e) => setNegotiationMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Link Partner Org
            </button>
          </form>

          {wb.federationLinks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No cross-org federation links established yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.federationLinks.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {l.partner_org_slug} ({l.negotiation_ms}ms, {l.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteFederationLink(l.id)}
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

      {wb.activeTab === 'f38' && (
        <section aria-label="F38 Standalone Web" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createWebProfile(workspaceSlug, onboardingSec);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Workspace Slug"
              value={workspaceSlug}
              onChange={(e) => setWorkspaceSlug(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Onboarding Seconds"
              type="number"
              value={onboardingSec}
              onChange={(e) => setOnboardingSec(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Provision Web Profile
            </button>
          </form>

          {wb.webProfiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No standalone web profiles provisioned yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.webProfiles.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {p.workspace_slug} ({p.sso_mode}, {p.onboarding_sec}s,{' '}
                    {p.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteWebProfile(p.id)}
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

      {wb.activeTab === 'f39' && (
        <section aria-label="F39 Desktop App" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createDesktopSession(deviceId, osPlatform, syncLatencyMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Device Identifier"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <select
              aria-label="OS Platform"
              value={osPlatform}
              onChange={(e) =>
                setOsPlatform(e.target.value as 'windows' | 'macos' | 'linux')
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="macos">macOS</option>
              <option value="windows">Windows</option>
              <option value="linux">Linux</option>
            </select>
            <input
              aria-label="Sync Latency ms"
              type="number"
              value={syncLatencyMs}
              onChange={(e) => setSyncLatencyMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Record Desktop Sync
            </button>
          </form>

          {wb.desktopSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No desktop sync sessions recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.desktopSessions.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {d.os_platform} ({d.sync_latency_ms}ms, {d.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteDesktopSession(d.id)}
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

      {wb.activeTab === 'f40' && (
        <section aria-label="F40 Platform SDK" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createPlatformBinding(platformTrack, bootstrapMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Platform Track"
              value={platformTrack}
              onChange={(e) =>
                setPlatformTrack(
                  e.target.value as
                    'health_hipaa_vpc' | 'talent_bridge' | 'standalone_only'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="health_hipaa_vpc">Health HIPAA VPC</option>
              <option value="talent_bridge">Talent Bridge</option>
              <option value="standalone_only">Standalone Only</option>
            </select>
            <input
              aria-label="Bootstrap ms"
              type="number"
              value={bootstrapMs}
              onChange={(e) => setBootstrapMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Bind Platform SDK
            </button>
          </form>

          {wb.platformBindings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No platform integration bindings saved yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.platformBindings.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {b.platform_track} (v{b.sdk_version}, {b.bootstrap_ms}ms,{' '}
                    {b.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deletePlatformBinding(b.id)}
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

export default Batch8ProdWorkbenchPage;
