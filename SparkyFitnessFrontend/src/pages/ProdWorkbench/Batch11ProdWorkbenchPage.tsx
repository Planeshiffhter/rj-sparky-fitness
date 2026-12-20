import React, { useState } from 'react';
import {
  type Batch11Tab,
  useBatch11ProdWorkbench,
} from '@/hooks/Prod/useBatch11ProdWorkbench';

const TABS: { id: Batch11Tab; label: string }[] = [
  { id: 'f51', label: 'F51 HR ROI Analytics' },
  { id: 'f52', label: 'F52 Cycle-Synced' },
  { id: 'f53', label: 'F53 Healthspan Score' },
  { id: 'f54', label: 'F54 FHIR R4 Export' },
  { id: 'f55', label: 'F55 Offline SQLite' },
];

const Batch11ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch11ProdWorkbench();

  const [orgUnit, setOrgUnit] = useState('Global Engineering');
  const [cohortSize, setCohortSize] = useState(520);
  const [burnoutIdx, setBurnoutIdx] = useState(29.5);

  const [cyclePhase, setCyclePhase] = useState<
    'menstrual' | 'follicular' | 'ovulatory' | 'luteal'
  >('follicular');

  const [vo2max, setVo2max] = useState(51.2);
  const [hrvMs, setHrvMs] = useState(74);

  const [clinicLabel, setClinicLabel] = useState('VitaTalent CHT Clinic');
  const [deviceLabel, setDeviceLabel] = useState('iPhone 16 Pro PWA');

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 11 (R14-F51..R14-F55)
          </h1>
          <p className="text-sm text-muted-foreground">
            HR Wellness ROI &amp; Burnout Analytics, E2EE Cycle-Synced Training,
            Healthspan Pace-of-Aging, Opt-In HL7 FHIR R4 Export, and
            Offline-First PWA Local SQLite CRDT Sync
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
          Loading Batch 11 production telemetry...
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

      <nav aria-label="Batch 11 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f51' && (
        <section aria-label="F51 HR ROI Analytics" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createHrRoi(orgUnit, cohortSize, burnoutIdx);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Org Unit Label"
              type="text"
              value={orgUnit}
              onChange={(e) => setOrgUnit(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Cohort Size"
              type="number"
              value={cohortSize}
              onChange={(e) => setCohortSize(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Burnout Risk Index"
              type="number"
              step="0.5"
              value={burnoutIdx}
              onChange={(e) => setBurnoutIdx(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Publish HR ROI Aggregate
            </button>
          </form>
          {wb.hrRoiItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No HR wellness ROI aggregates yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.hrRoiItems.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.org_unit_label} · {item.cohort_size} staff · NRR{' '}
                    {item.projected_nrr_pct}% ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteHrRoi(item.id)}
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

      {wb.activeTab === 'f52' && (
        <section aria-label="F52 Cycle-Synced" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCyclePlan(cyclePhase);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <select
              aria-label="Cycle Phase"
              value={cyclePhase}
              onChange={(e) =>
                setCyclePhase(
                  e.target.value as
                    'menstrual' | 'follicular' | 'ovulatory' | 'luteal'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="menstrual">Menstrual</option>
              <option value="follicular">Follicular</option>
              <option value="ovulatory">Ovulatory</option>
              <option value="luteal">Luteal</option>
            </select>
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Sync E2EE Cycle Plan
            </button>
          </form>
          {wb.cyclePlans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No cycle-synced plans yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.cyclePlans.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.cycle_phase} · {item.intensity_multiplier}x (
                    {item.e2ee_cipher_algo}, {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCyclePlan(item.id)}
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

      {wb.activeTab === 'f53' && (
        <section aria-label="F53 Healthspan Score" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createHealthspanScore(vo2max, hrvMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="VO2max"
              type="number"
              step="0.1"
              value={vo2max}
              onChange={(e) => setVo2max(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="HRV ms"
              type="number"
              value={hrvMs}
              onChange={(e) => setHrvMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Compute Healthspan Score
            </button>
          </form>
          {wb.healthspanScores.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No healthspan scores yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.healthspanScores.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    Score {item.healthspan_score}/100 · Pace{' '}
                    {item.pace_of_aging}x ({item.wellness_disclaimer})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteHealthspanScore(item.id)}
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

      {wb.activeTab === 'f54' && (
        <section aria-label="F54 FHIR R4 Export" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createFhirExport(clinicLabel);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Target Clinic Label"
              type="text"
              value={clinicLabel}
              onChange={(e) => setClinicLabel(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Export FHIR R4 Bundle
            </button>
          </form>
          {wb.fhirExports.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No FHIR R4 exports yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.fhirExports.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.target_clinic_label} · {item.resource_count} resources
                    ({item.export_mode})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteFhirExport(item.id)}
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

      {wb.activeTab === 'f55' && (
        <section aria-label="F55 Offline SQLite" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createOfflineSync(deviceLabel);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Device Label"
              type="text"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Sync Offline SQLite Delta
            </button>
          </form>
          {wb.offlineSyncs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No offline SQLite syncs yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.offlineSyncs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.device_label} · {item.merged_set_count} merged ·{' '}
                    {item.lost_sets_count} lost ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteOfflineSync(item.id)}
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

export default Batch11ProdWorkbenchPage;
