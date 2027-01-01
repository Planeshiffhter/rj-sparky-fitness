import React, { useState } from 'react';
import {
  type Batch16Tab,
  useBatch16ProdWorkbench,
} from '@/hooks/Prod/useBatch16ProdWorkbench';

const TABS: { id: Batch16Tab; label: string }[] = [
  { id: 'f76', label: 'F76 White-Label Gym' },
  { id: 'f77', label: 'F77 DP Benchmarks' },
  { id: 'f78', label: 'F78 Ergonomic Breaks' },
  { id: 'f79', label: 'F79 Open-Weight AI' },
  { id: 'f80', label: 'F80 Autonomous NL' },
];

const Batch16ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch16ProdWorkbench();

  const [gymBrandName, setGymBrandName] = useState('Apex Barbell Club');
  const [customDomain, setCustomDomain] = useState('app.apexbarbell.fit');
  const [cohortSegment, setCohortSegment] = useState('endurance_30_45_hrv');
  const [drillName, setDrillName] = useState('Thoracic Spine Desk Opener');
  const [modelId, setModelId] = useState('Qwen3-VL-8B');
  const [gpuTier, setGpuTier] = useState<
    'budget_l4' | 'balanced_a40' | 'enterprise_h100'
  >('balanced_a40');
  const [toolAction, setToolAction] = useState<
    | 'sync_garmin_biometrics'
    | 'log_meal_photo_macros'
    | 'trigger_ha_wellness_scene'
    | 'adapt_training_block'
    | 'export_clinician_summary'
  >('sync_garmin_biometrics');
  const [nlIntent, setNlIntent] = useState(
    'Sync overnight Garmin HRV and adjust today training load'
  );

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 16 (R14-F76..R14-F80)
          </h1>
          <p className="text-sm text-muted-foreground">
            White-Label Gym &amp; Studio App, Epsilon-DP Population Benchmark
            API, Ergonomic Desk Micro-Breaks, Open-Weight AI Unit Economics, and
            Autonomous Natural-Language AI Execution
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
          Loading Batch 16 production telemetry...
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

      <nav aria-label="Batch 16 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f76' && (
        <section aria-label="F76 White-Label Gym" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createGym(gymBrandName, customDomain);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Gym Brand Name"
              value={gymBrandName}
              onChange={(e) => setGymBrandName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Custom Domain"
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Provision White-Label Gym
            </button>
          </form>
          {wb.gyms.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No white-label gym tenants yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.gyms.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.gym_brand_name} · {item.custom_domain} (
                    {item.active_white_label_gyms_count} gyms)
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteGym(item.id)}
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

      {wb.activeTab === 'f77' && (
        <section aria-label="F77 DP Benchmarks" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createBenchmark(cohortSegment);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Cohort Segment"
              value={cohortSegment}
              onChange={(e) => setCohortSegment(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Publish DP Benchmark
            </button>
          </form>
          {wb.benchmarks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No population benchmarks yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.benchmarks.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.cohort_segment} · ε={item.epsilon_dp_budget} ·{' '}
                    {item.active_ent_contracts_count} contracts
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteBenchmark(item.id)}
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

      {wb.activeTab === 'f78' && (
        <section aria-label="F78 Ergonomic Breaks" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createMicrobreak(drillName);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Drill Name"
              value={drillName}
              onChange={(e) => setDrillName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Schedule Micro-Break
            </button>
          </form>
          {wb.microbreaks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No ergonomic micro-breaks yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.microbreaks.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.drill_name} · {item.break_duration_seconds}s ·{' '}
                    {item.weekly_b2b_dau_pct}% DAU
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteMicrobreak(item.id)}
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

      {wb.activeTab === 'f79' && (
        <section aria-label="F79 Open-Weight AI" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createOpenWeightModel(modelId, gpuTier);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Model ID"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <select
              aria-label="GPU Tier"
              value={gpuTier}
              onChange={(e) =>
                setGpuTier(
                  e.target.value as
                    'budget_l4' | 'balanced_a40' | 'enterprise_h100'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="budget_l4">Budget L4</option>
              <option value="balanced_a40">Balanced A40</option>
              <option value="enterprise_h100">Enterprise H100</option>
            </select>
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Approve Open-Weight Model
            </button>
          </form>
          {wb.openWeightModels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No open-weight AI profiles yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.openWeightModels.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.model_id} · {item.gpu_tier} · $
                    {item.cost_per_active_user_usd}/user (
                    {item.gross_margin_pct}% margin)
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteOpenWeightModel(item.id)}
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

      {wb.activeTab === 'f80' && (
        <section aria-label="F80 Autonomous NL" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createAutonomousExec(toolAction, nlIntent);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Tool Action"
              value={toolAction}
              onChange={(e) =>
                setToolAction(
                  e.target.value as
                    | 'sync_garmin_biometrics'
                    | 'log_meal_photo_macros'
                    | 'trigger_ha_wellness_scene'
                    | 'adapt_training_block'
                    | 'export_clinician_summary'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="sync_garmin_biometrics">
                sync_garmin_biometrics
              </option>
              <option value="log_meal_photo_macros">
                log_meal_photo_macros
              </option>
              <option value="trigger_ha_wellness_scene">
                trigger_ha_wellness_scene
              </option>
              <option value="adapt_training_block">adapt_training_block</option>
              <option value="export_clinician_summary">
                export_clinician_summary
              </option>
            </select>
            <input
              aria-label="Natural Language Intent"
              value={nlIntent}
              onChange={(e) => setNlIntent(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Execute NL Action
            </button>
          </form>
          {wb.autonomousExecs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No autonomous NL executions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.autonomousExecs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.tool_action} · {item.execution_latency_ms}ms (
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteAutonomousExec(item.id)}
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

export default Batch16ProdWorkbenchPage;
