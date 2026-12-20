import React, { useState } from 'react';
import {
  type Batch5Tab,
  useBatch5ProdWorkbench,
} from '@/hooks/Prod/useBatch5ProdWorkbench';

const TABS: { id: Batch5Tab; label: string }[] = [
  { id: 'f21', label: 'F21 Edge Caching' },
  { id: 'f22', label: 'F22 CRDT Co-Editing' },
  { id: 'f23', label: 'F23 Embedded BI' },
  { id: 'f24', label: 'F24 PDF/A Export' },
  { id: 'f25', label: 'F25 Feature Flags' },
];

const Batch5ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch5ProdWorkbench();

  const [routeKey, setRouteKey] = useState('/api/exercises/run-programs');
  const [singleflightKey, setSingleflightKey] = useState('sf:run-programs:v1');
  const [baselineMs, setBaselineMs] = useState(200);
  const [observedMs, setObservedMs] = useState(90);

  const [docKey, setDocKey] = useState('workout-plan-template-01');
  const [deltaB64, setDeltaB64] = useState('AQIDBA==');
  const [activeEditors, setActiveEditors] = useState(8);
  const [propMs, setPropMs] = useState(22);

  const [dashboardSlug, setDashboardSlug] = useState('executive-retention-v1');
  const [cronExpr, setCronExpr] = useState('0 8 * * 1');
  const [biRenderMs, setBiRenderMs] = useState(140);

  const [templateId, setTemplateId] = useState('branded-progress-pack-v1');
  const [pdfaProfile, setPdfaProfile] = useState('PDF/A-2b');
  const [pdfRenderMs, setPdfRenderMs] = useState(480);

  const [flagKey, setFlagKey] = useState('progressive-overload-v2');
  const [subjectKey, setSubjectKey] = useState('athlete-001');
  const [rolloutPct, setRolloutPct] = useState(50);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 5 (R14-F21..R14-F25)
          </h1>
          <p className="text-sm text-muted-foreground">
            Edge Caching, CRDT Co-Editing, Embedded Analytics, Deterministic
            PDF/A Export, and Feature Flags SDK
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
          Loading Batch 5 production telemetry...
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

      <nav aria-label="Batch 5 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f21' && (
        <section aria-label="F21 Edge Caching" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createBenchmark(
                routeKey,
                singleflightKey,
                baselineMs,
                observedMs
              );
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-5"
          >
            <input
              aria-label="Route Key"
              value={routeKey}
              onChange={(e) => setRouteKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Singleflight Key"
              value={singleflightKey}
              onChange={(e) => setSingleflightKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Baseline P95 ms"
              type="number"
              value={baselineMs}
              onChange={(e) => setBaselineMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Observed P95 ms"
              type="number"
              value={observedMs}
              onChange={(e) => setObservedMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Record Benchmark
            </button>
          </form>

          {wb.benchmarks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No edge caching benchmarks recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.benchmarks.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {b.route_key} ({b.baseline_p95_ms}ms → {b.observed_p95_ms}
                    ms, {b.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteBenchmark(b.id)}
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

      {wb.activeTab === 'f22' && (
        <section aria-label="F22 CRDT Co-Editing" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createSnapshot(docKey, deltaB64, activeEditors, propMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-5"
          >
            <input
              aria-label="Document Key"
              value={docKey}
              onChange={(e) => setDocKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Delta Payload Base64"
              value={deltaB64}
              onChange={(e) => setDeltaB64(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Active Editors"
              type="number"
              value={activeEditors}
              onChange={(e) => setActiveEditors(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Propagation P95 ms"
              type="number"
              value={propMs}
              onChange={(e) => setPropMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Sync Snapshot
            </button>
          </form>

          {wb.snapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No CRDT snapshots synced yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.snapshots.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {s.document_key} ({s.active_editors_count} editors,{' '}
                    {s.propagation_p95_ms}ms, {s.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteSnapshot(s.id)}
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

      {wb.activeTab === 'f23' && (
        <section aria-label="F23 Embedded Analytics" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createSchedule(dashboardSlug, cronExpr, biRenderMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Dashboard Slug"
              value={dashboardSlug}
              onChange={(e) => setDashboardSlug(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Cron Expression"
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Render P95 ms"
              type="number"
              value={biRenderMs}
              onChange={(e) => setBiRenderMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Create Schedule
            </button>
          </form>

          {wb.schedules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No embedded analytics schedules created yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.schedules.map((sc) => (
                <li
                  key={sc.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {sc.dashboard_slug} ({sc.cron_expression}, {sc.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteSchedule(sc.id)}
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

      {wb.activeTab === 'f24' && (
        <section aria-label="F24 PDF Report Export" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createExportJob(templateId, pdfaProfile, pdfRenderMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Template ID"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="PDF/A Profile"
              value={pdfaProfile}
              onChange={(e) => setPdfaProfile(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="PDF Render P95 ms"
              type="number"
              value={pdfRenderMs}
              onChange={(e) => setPdfRenderMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Queue Export Job
            </button>
          </form>

          {wb.exportJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No PDF export jobs queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.exportJobs.map((job) => (
                <li
                  key={job.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {job.template_id} ({job.pdfa_profile}, {job.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteExportJob(job.id)}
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

      {wb.activeTab === 'f25' && (
        <section aria-label="F25 Feature Flags" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createAssignment(flagKey, subjectKey, rolloutPct);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Flag Key"
              value={flagKey}
              onChange={(e) => setFlagKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Subject Key"
              value={subjectKey}
              onChange={(e) => setSubjectKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Rollout Percentage"
              type="number"
              min={0}
              max={100}
              value={rolloutPct}
              onChange={(e) => setRolloutPct(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Evaluate Flag
            </button>
          </form>

          {wb.assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No feature flag assignments evaluated yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.assignments.map((asg) => (
                <li
                  key={asg.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {asg.flag_key} / {asg.subject_key} → {asg.assigned_variant}{' '}
                    (bucket {asg.bucket_value})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteAssignment(asg.id)}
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

export default Batch5ProdWorkbenchPage;
