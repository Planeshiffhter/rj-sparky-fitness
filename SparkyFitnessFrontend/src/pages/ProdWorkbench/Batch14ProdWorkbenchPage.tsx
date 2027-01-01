import React, { useState } from 'react';
import {
  type Batch14Tab,
  useBatch14ProdWorkbench,
} from '@/hooks/Prod/useBatch14ProdWorkbench';

const TABS: { id: Batch14Tab; label: string }[] = [
  { id: 'f66', label: 'F66 Fit Wrapped' },
  { id: 'f67', label: 'F67 Regional Cuisine' },
  { id: 'f68', label: 'F68 Menu Macros' },
  { id: 'f69', label: 'F69 GLP-1 Protein' },
  { id: 'f70', label: 'F70 Injury Swaps' },
];

const Batch14ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch14ProdWorkbench();

  const [recapMonth, setRecapMonth] = useState('2026-12');
  const [regionCode, setRegionCode] = useState<
    'india' | 'apac' | 'latam' | 'mena'
  >('india');
  const [dishName, setDishName] = useState('Paneer Tikka Bowl');
  const [restaurantLabel, setRestaurantLabel] = useState('Tandoor Express');
  const [topDish, setTopDish] = useState('Grilled Tandoori Chicken');
  const [proteinGPerKg, setProteinGPerKg] = useState(1.8);
  const [resistanceSessions, setResistanceSessions] = useState(3);
  const [affectedJoint, setAffectedJoint] = useState('anterior_shoulder');
  const [painSeverity, setPainSeverity] = useState(4);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 14 (R14-F66..R14-F70)
          </h1>
          <p className="text-sm text-muted-foreground">
            Fit Wrapped 9:16 Reels, Regional Cuisine Nutrition Graph, Restaurant
            Menu Macro Recommender, GLP-1 Protein Guard, and Injury-Aware
            Workout Auto-Substitution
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
          Loading Batch 14 production telemetry...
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

      <nav aria-label="Batch 14 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f66' && (
        <section aria-label="F66 Fit Wrapped" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createReel(recapMonth);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Recap Month"
              value={recapMonth}
              onChange={(e) => setRecapMonth(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Render Fit Wrapped Reel
            </button>
          </form>
          {wb.reels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Fit Wrapped reels yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.reels.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.recap_month} · {item.aspect_ratio} ·{' '}
                    {item.social_share_rate_pct}% share ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteReel(item.id)}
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

      {wb.activeTab === 'f67' && (
        <section aria-label="F67 Regional Cuisine" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createRegionalDish(regionCode, dishName);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Region Code"
              value={regionCode}
              onChange={(e) =>
                setRegionCode(
                  e.target.value as 'india' | 'apac' | 'latam' | 'mena'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="india">India</option>
              <option value="apac">APAC</option>
              <option value="latam">LatAm</option>
              <option value="mena">MENA</option>
            </select>
            <input
              aria-label="Dish Name"
              value={dishName}
              onChange={(e) => setDishName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Add Regional Dish
            </button>
          </form>
          {wb.regionalDishes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No regional cuisine nodes yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.regionalDishes.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.region_code} · {item.dish_name} ·{' '}
                    {item.macro_accuracy_pct}% (±{item.confidence_band_pct}%)
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteRegionalDish(item.id)}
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

      {wb.activeTab === 'f68' && (
        <section aria-label="F68 Menu Macros" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createMenuRec(restaurantLabel, topDish);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Restaurant Label"
              value={restaurantLabel}
              onChange={(e) => setRestaurantLabel(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Top Dish Recommendation"
              value={topDish}
              onChange={(e) => setTopDish(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Recommend Dish
            </button>
          </form>
          {wb.menuRecs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No menu macro recommendations yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.menuRecs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.restaurant_label} · {item.top_dish_recommendation} (
                    {item.monthly_usage_count}x/mo)
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteMenuRec(item.id)}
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

      {wb.activeTab === 'f69' && (
        <section aria-label="F69 GLP-1 Protein" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createGlp1Guard(proteinGPerKg, resistanceSessions);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Protein g/kg"
              type="number"
              step="0.1"
              value={proteinGPerKg}
              onChange={(e) => setProteinGPerKg(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Resistance Sessions Per Week"
              type="number"
              value={resistanceSessions}
              onChange={(e) => setResistanceSessions(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Log Protein Guard
            </button>
          </form>
          {wb.glp1Guards.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No GLP-1 protein guard records yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.glp1Guards.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.protein_g_per_kg} g/kg ·{' '}
                    {item.resistance_sessions_per_week} lifts/wk ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteGlp1Guard(item.id)}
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

      {wb.activeTab === 'f70' && (
        <section aria-label="F70 Injury Swaps" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createInjurySub(affectedJoint, painSeverity);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Affected Joint"
              value={affectedJoint}
              onChange={(e) => setAffectedJoint(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Pain Severity (1-10)"
              type="number"
              min={1}
              max={10}
              value={painSeverity}
              onChange={(e) => setPainSeverity(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Auto-Substitute Exercise
            </button>
          </form>
          {wb.injurySubs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No injury substitutions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.injurySubs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.affected_joint} (pain {item.pain_severity_score}/10) ·{' '}
                    {item.original_exercise} → {item.substituted_exercise} (
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteInjurySub(item.id)}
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

export default Batch14ProdWorkbenchPage;
