import React, { useState } from 'react';
import {
  type Batch15Tab,
  useBatch15ProdWorkbench,
} from '@/hooks/Prod/useBatch15ProdWorkbench';

const TABS: { id: Batch15Tab; label: string }[] = [
  { id: 'f71', label: 'F71 Sovereign Pack' },
  { id: 'f72', label: 'F72 Retention Lab' },
  { id: 'f73', label: 'F73 Coach Store' },
  { id: 'f74', label: 'F74 Wellness MCP' },
  { id: 'f75', label: 'F75 Sweat Modeler' },
];

const Batch15ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch15ProdWorkbench();

  const [deploymentMode, setDeploymentMode] = useState<
    'docker_single' | 'helm_vpc' | 'air_gapped_bundle'
  >('helm_vpc');
  const [experimentKey, setExperimentKey] = useState('onboarding_nudge_v3');
  const [programTitle, setProgramTitle] = useState('12-Week Strength Block');
  const [priceCents, setPriceCents] = useState(9900);
  const [agentClientName, setAgentClientName] = useState('Kestrel Wellness');
  const [ambientTempC, setAmbientTempC] = useState(31.5);
  const [sweatRate, setSweatRate] = useState(1.25);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 15 (R14-F71..R14-F75)
          </h1>
          <p className="text-sm text-muted-foreground">
            Self-Hosted Sovereign Docker/Helm Pack, R16 Retention Experiment
            Lab, Verified Coach Marketplace, Personal Wellness MCP Server, and
            Hydration &amp; Sweat-Rate Modeler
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
          Loading Batch 15 production telemetry...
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

      <nav aria-label="Batch 15 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f71' && (
        <section aria-label="F71 Sovereign Pack" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createSovereignPack(deploymentMode);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <select
              aria-label="Deployment Mode"
              value={deploymentMode}
              onChange={(e) =>
                setDeploymentMode(
                  e.target.value as
                    'docker_single' | 'helm_vpc' | 'air_gapped_bundle'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="docker_single">Docker Single</option>
              <option value="helm_vpc">Helm VPC</option>
              <option value="air_gapped_bundle">Air-Gapped Bundle</option>
            </select>
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Package Sovereign Bundle
            </button>
          </form>
          {wb.sovereignPacks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sovereign packs yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.sovereignPacks.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.deployment_mode} · {item.docker_pull_count} pulls (
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteSovereignPack(item.id)}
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

      {wb.activeTab === 'f72' && (
        <section aria-label="F72 Retention Lab" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createExperiment(experimentKey);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Experiment Key"
              value={experimentKey}
              onChange={(e) => setExperimentKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Launch Experiment
            </button>
          </form>
          {wb.experiments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No retention experiments yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.experiments.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.experiment_key} · cap{' '}
                    {item.global_frequency_cap_per_day}/day ·{' '}
                    {item.experiments_per_quarter}/qtr
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteExperiment(item.id)}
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

      {wb.activeTab === 'f73' && (
        <section aria-label="F73 Coach Store" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCoachProgram(programTitle, priceCents);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Program Title"
              value={programTitle}
              onChange={(e) => setProgramTitle(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Price Cents"
              type="number"
              value={priceCents}
              onChange={(e) => setPriceCents(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Publish Program
            </button>
          </form>
          {wb.coachPrograms.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No coach marketplace programs yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.coachPrograms.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.program_title} · ★{item.coach_rating_score} · fee{' '}
                    {item.platform_take_cents}c
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCoachProgram(item.id)}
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

      {wb.activeTab === 'f74' && (
        <section aria-label="F74 Wellness MCP" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createMcpGrant(agentClientName);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Agent Client Name"
              value={agentClientName}
              onChange={(e) => setAgentClientName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Issue MCP Grant
            </button>
          </form>
          {wb.mcpGrants.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No personal wellness MCP grants yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.mcpGrants.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.agent_client_name} · {item.pro_mcp_adoption_pct}%
                    adoption ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteMcpGrant(item.id)}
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

      {wb.activeTab === 'f75' && (
        <section aria-label="F75 Sweat Modeler" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createHydrationModel(ambientTempC, sweatRate);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Ambient Temp C"
              type="number"
              step="0.5"
              value={ambientTempC}
              onChange={(e) => setAmbientTempC(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Sweat Rate L/hr"
              type="number"
              step="0.05"
              value={sweatRate}
              onChange={(e) => setSweatRate(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Calibrate Hydration Model
            </button>
          </form>
          {wb.hydrationModels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hydration models yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.hydrationModels.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.ambient_temp_c}°C · {item.sweat_rate_l_per_hr} L/hr ·{' '}
                    {item.sodium_mg_per_hr} mg/hr ({item.fluid_loss_error_pct}%
                    err)
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteHydrationModel(item.id)}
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

export default Batch15ProdWorkbenchPage;
