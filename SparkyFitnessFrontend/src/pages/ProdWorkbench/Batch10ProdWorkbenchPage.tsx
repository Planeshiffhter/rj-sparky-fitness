import React, { useState } from 'react';
import {
  type Batch10Tab,
  useBatch10ProdWorkbench,
} from '@/hooks/Prod/useBatch10ProdWorkbench';

const TABS: { id: Batch10Tab; label: string }[] = [
  { id: 'f46', label: 'F46 Grocery & Meal' },
  { id: 'f47', label: 'F47 Hypertrophy Coach' },
  { id: 'f48', label: 'F48 Endurance CTL/ATL' },
  { id: 'f49', label: 'F49 Trainer Portal' },
  { id: 'f50', label: 'F50 Corporate Wellness' },
];

const Batch10ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch10ProdWorkbench();

  const [planTitle, setPlanTitle] = useState('Lean High-Protein Week');
  const [budgetCents, setBudgetCents] = useState(8000);
  const [costCents, setCostCents] = useState(7150);

  const [mesocycleName, setMesocycleName] = useState('Upper/Lower Block 2');
  const [weeklySets, setWeeklySets] = useState(16);
  const [targetRpe, setTargetRpe] = useState(8.0);

  const [raceDistance, setRaceDistance] = useState<
    '5k' | '10k' | 'half_marathon' | 'marathon'
  >('10k');
  const [trimpScore, setTrimpScore] = useState(145);

  const [rosterName, setRosterName] = useState('Spring Coaching Cohort');
  const [clientCount, setClientCount] = useState(28);

  const [challengeName, setChallengeName] = useState('Q2 Step & Sleep Quest');
  const [participantCount, setParticipantCount] = useState(42);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 10 (R14-F46..R14-F50)
          </h1>
          <p className="text-sm text-muted-foreground">
            Smart Grocery &amp; Budget Meal Planner, Adaptive Hypertrophy &amp;
            Auto-Deload Coach, Endurance CTL/ATL Race Predictor, Multi-Tenant
            Trainer Portal, and Corporate Wellness Challenges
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
          Loading Batch 10 production telemetry...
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

      <nav aria-label="Batch 10 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f46' && (
        <section aria-label="F46 Grocery & Meal" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createGroceryPlan(planTitle, budgetCents, costCents);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Plan Title"
              type="text"
              value={planTitle}
              onChange={(e) => setPlanTitle(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Weekly Budget Cents"
              type="number"
              value={budgetCents}
              onChange={(e) => setBudgetCents(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Estimated Cost Cents"
              type="number"
              value={costCents}
              onChange={(e) => setCostCents(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Grocery Plan
            </button>
          </form>
          {wb.groceryPlans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No grocery meal plans yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.groceryPlans.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.plan_title} · ${item.estimated_cost_cents / 100} / $
                    {item.weekly_budget_cents / 100} ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteGroceryPlan(item.id)}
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

      {wb.activeTab === 'f47' && (
        <section aria-label="F47 Hypertrophy Coach" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createHypertrophyPlan(
                mesocycleName,
                weeklySets,
                targetRpe
              );
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Mesocycle Name"
              type="text"
              value={mesocycleName}
              onChange={(e) => setMesocycleName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Weekly Sets"
              type="number"
              value={weeklySets}
              onChange={(e) => setWeeklySets(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Target RPE"
              type="number"
              step="0.5"
              value={targetRpe}
              onChange={(e) => setTargetRpe(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Hypertrophy Plan
            </button>
          </form>
          {wb.hypertrophyPlans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hypertrophy plans yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.hypertrophyPlans.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.mesocycle_name} · {item.weekly_sets} sets @ RPE{' '}
                    {item.target_rpe} ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteHypertrophyPlan(item.id)}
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

      {wb.activeTab === 'f48' && (
        <section aria-label="F48 Endurance CTL/ATL" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createEnduranceModel(raceDistance, trimpScore);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Race Distance"
              value={raceDistance}
              onChange={(e) =>
                setRaceDistance(
                  e.target.value as '5k' | '10k' | 'half_marathon' | 'marathon'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="5k">5K</option>
              <option value="10k">10K</option>
              <option value="half_marathon">Half Marathon</option>
              <option value="marathon">Marathon</option>
            </select>
            <input
              aria-label="TRIMP Score"
              type="number"
              value={trimpScore}
              onChange={(e) => setTrimpScore(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Log Endurance Model
            </button>
          </form>
          {wb.enduranceModels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No endurance race models yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.enduranceModels.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.race_distance} · CTL {item.ctl_score} / ATL{' '}
                    {item.atl_score} ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteEnduranceModel(item.id)}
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

      {wb.activeTab === 'f49' && (
        <section aria-label="F49 Trainer Portal" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createTrainerRoster(rosterName, clientCount);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Roster Name"
              type="text"
              value={rosterName}
              onChange={(e) => setRosterName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Active Client Count"
              type="number"
              value={clientCount}
              onChange={(e) => setClientCount(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Trainer Roster
            </button>
          </form>
          {wb.trainerRosters.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No trainer rosters yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.trainerRosters.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.roster_name} · {item.active_client_count} clients (
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteTrainerRoster(item.id)}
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

      {wb.activeTab === 'f50' && (
        <section aria-label="F50 Corporate Wellness" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCorporateChallenge(challengeName, participantCount);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Challenge Name"
              type="text"
              value={challengeName}
              onChange={(e) => setChallengeName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Participant Count"
              type="number"
              value={participantCount}
              onChange={(e) => setParticipantCount(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Corporate Challenge
            </button>
          </form>
          {wb.corporateChallenges.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No corporate challenges yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.corporateChallenges.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.challenge_name} · {item.participant_count} staff ·{' '}
                    {item.participation_rate_pct}% ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCorporateChallenge(item.id)}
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

export default Batch10ProdWorkbenchPage;
