import React, { useState } from 'react';
import {
  type Batch13Tab,
  useBatch13ProdWorkbench,
} from '@/hooks/Prod/useBatch13ProdWorkbench';

const TABS: { id: Batch13Tab; label: string }[] = [
  { id: 'f61', label: 'F61 PDF Packs' },
  { id: 'f62', label: 'F62 HRIS/SSO' },
  { id: 'f63', label: 'F63 Stipend Ledger' },
  { id: 'f64', label: 'F64 WebRTC PT' },
  { id: 'f65', label: 'F65 Circadian Sleep' },
];

const Batch13ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch13ProdWorkbench();

  const [clientLabel, setClientLabel] = useState('Jordan Lee');
  const [whiteLabelBrand, setWhiteLabelBrand] = useState('peak_pt_studio');

  const [hrisProvider, setHrisProvider] = useState<
    'workday' | 'okta' | 'bamboohr'
  >('workday');
  const [syncedMemberCount, setSyncedMemberCount] = useState(250);

  const [rewardChannel, setRewardChannel] = useState<
    'gift_card' | 'hsa' | 'gear_stipend'
  >('gift_card');
  const [gmvCents, setGmvCents] = useState(5000);

  const [roomCode, setRoomCode] = useState('pt-room-alpha');
  const [bandwidthKbps, setBandwidthKbps] = useState(1200);

  const [scheduleMode, setScheduleMode] = useState<
    'standard' | 'shift_work' | 'jet_lag'
  >('jet_lag');
  const [avgSleepGain, setAvgSleepGain] = useState(28);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 13 (R14-F61..R14-F65)
          </h1>
          <p className="text-sm text-muted-foreground">
            Branded Client Progress PDF Packs, HRIS &amp; SSO Auto-Provisioning,
            Wellness Stipend Marketplace, Live Video PT WebRTC Check-Ins, and
            Sleep Debt &amp; Circadian Optimizer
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
          Loading Batch 13 production telemetry...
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

      <nav aria-label="Batch 13 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f61' && (
        <section aria-label="F61 PDF Packs" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createClientPack(clientLabel, whiteLabelBrand);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Client Label"
              value={clientLabel}
              onChange={(e) => setClientLabel(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="White-Label Brand"
              value={whiteLabelBrand}
              onChange={(e) => setWhiteLabelBrand(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create PDF Pack
            </button>
          </form>
          {wb.clientPacks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No client progress PDF packs yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.clientPacks.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.client_label} · {item.white_label_brand} ·{' '}
                    {item.coach_weekly_use_pct}% weekly use ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteClientPack(item.id)}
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

      {wb.activeTab === 'f62' && (
        <section aria-label="F62 HRIS SSO" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createHrisSync(hrisProvider, syncedMemberCount);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="HRIS Provider"
              value={hrisProvider}
              onChange={(e) =>
                setHrisProvider(
                  e.target.value as 'workday' | 'okta' | 'bamboohr'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="workday">Workday</option>
              <option value="okta">Okta</option>
              <option value="bamboohr">BambooHR</option>
            </select>
            <input
              aria-label="Synced Member Count"
              type="number"
              value={syncedMemberCount}
              onChange={(e) => setSyncedMemberCount(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Sync HRIS Roster
            </button>
          </form>
          {wb.hrisSyncs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No HRIS/SSO sync records yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.hrisSyncs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.hris_provider} ({item.protocol_mode}) ·{' '}
                    {item.synced_member_count} members ·{' '}
                    {item.onboarding_minutes}m
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteHrisSync(item.id)}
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

      {wb.activeTab === 'f63' && (
        <section aria-label="F63 Stipend Ledger" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createStipendRedemption(rewardChannel, gmvCents);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Reward Channel"
              value={rewardChannel}
              onChange={(e) =>
                setRewardChannel(
                  e.target.value as 'gift_card' | 'hsa' | 'gear_stipend'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="gift_card">Gift Card</option>
              <option value="hsa">HSA</option>
              <option value="gear_stipend">Gear Stipend</option>
            </select>
            <input
              aria-label="GMV Cents"
              type="number"
              value={gmvCents}
              onChange={(e) => setGmvCents(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Redeem Stipend
            </button>
          </form>
          {wb.stipendRedemptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No stipend redemptions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.stipendRedemptions.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.reward_channel} · {item.points_redeemed} pts · fee{' '}
                    {item.platform_fee_cents}c ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteStipendRedemption(item.id)}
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

      {wb.activeTab === 'f64' && (
        <section aria-label="F64 WebRTC PT" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createWebrtcSession(roomCode, bandwidthKbps);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Room Code"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Bandwidth kbps"
              type="number"
              value={bandwidthKbps}
              onChange={(e) => setBandwidthKbps(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Start PT Room
            </button>
          </form>
          {wb.webrtcSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No WebRTC PT sessions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.webrtcSessions.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.room_code} · {item.media_mode} · {item.bandwidth_kbps}{' '}
                    kbps
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteWebrtcSession(item.id)}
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

      {wb.activeTab === 'f65' && (
        <section aria-label="F65 Circadian Sleep" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCircadianPlan(scheduleMode, avgSleepGain);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Schedule Mode"
              value={scheduleMode}
              onChange={(e) =>
                setScheduleMode(
                  e.target.value as 'standard' | 'shift_work' | 'jet_lag'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="standard">Standard</option>
              <option value="shift_work">Shift Work</option>
              <option value="jet_lag">Jet Lag</option>
            </select>
            <input
              aria-label="Avg Sleep Gain Minutes"
              type="number"
              value={avgSleepGain}
              onChange={(e) => setAvgSleepGain(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Sleep Plan
            </button>
          </form>
          {wb.circadianPlans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No circadian sleep plans yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.circadianPlans.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.schedule_mode} · +{item.avg_sleep_gain_minutes}m ·{' '}
                    {item.light_exposure_window}
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCircadianPlan(item.id)}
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

export default Batch13ProdWorkbenchPage;
