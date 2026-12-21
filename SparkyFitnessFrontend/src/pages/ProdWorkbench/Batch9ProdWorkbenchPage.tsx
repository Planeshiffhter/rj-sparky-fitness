import React, { useState } from 'react';
import {
  type Batch9Tab,
  useBatch9ProdWorkbench,
} from '@/hooks/Prod/useBatch9ProdWorkbench';

const TABS: { id: Batch9Tab; label: string }[] = [
  { id: 'f41', label: 'F41 Kalman TDEE' },
  { id: 'f42', label: 'F42 Wearable Hub' },
  { id: 'f43', label: 'F43 Readiness & Strain' },
  { id: 'f44', label: 'F44 Barcode OCR' },
  { id: 'f45', label: 'F45 Multimodal Meal' },
];

const Batch9ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch9ProdWorkbench();

  const [weightKg, setWeightKg] = useState(77.5);
  const [avgIntakeKcal, setAvgIntakeKcal] = useState(2380);
  const [provider, setProvider] = useState<
    'garmin' | 'oura' | 'whoop' | 'apple_health' | 'fitbit'
  >('garmin');
  const [records, setRecords] = useState(142);
  const [hrvMs, setHrvMs] = useState(74);
  const [rhrBpm, setRhrBpm] = useState(52);
  const [sleepHours, setSleepHours] = useState(7.8);
  const [gtin, setGtin] = useState('0049000042566');
  const [productName, setProductName] = useState('Greek Yogurt 0%');
  const [caloriesKcal, setCaloriesKcal] = useState(150);
  const [grams, setGrams] = useState(320);
  const [mealKcal, setMealKcal] = useState(540);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 9 (R14-F41..R14-F45)
          </h1>
          <p className="text-sm text-muted-foreground">
            Kalman Adaptive TDEE, Multi-Wearable Hub, Hardware-Agnostic
            Readiness &amp; Strain, Zero-Paywall Barcode OCR, and Multimodal
            Meal Logging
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
          Loading Batch 9 production telemetry...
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

      <nav aria-label="Batch 9 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f41' && (
        <section aria-label="F41 Kalman TDEE" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createTdeeEstimate(weightKg, avgIntakeKcal);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Observed Weight kg"
              type="number"
              step="0.1"
              value={weightKg}
              onChange={(e) => setWeightKg(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Average Intake kcal"
              type="number"
              value={avgIntakeKcal}
              onChange={(e) => setAvgIntakeKcal(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Compute Kalman TDEE
            </button>
          </form>

          {wb.tdeeEstimates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Kalman TDEE estimates computed yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.tdeeEstimates.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {t.estimated_tdee_kcal} kcal (err {t.kalman_error_kcal}{' '}
                    kcal, {t.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteTdeeEstimate(t.id)}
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

      {wb.activeTab === 'f42' && (
        <section aria-label="F42 Wearable Hub" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createWearableSync(provider, records);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Wearable Provider"
              value={provider}
              onChange={(e) =>
                setProvider(
                  e.target.value as
                    'garmin' | 'oura' | 'whoop' | 'apple_health' | 'fitbit'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="garmin">Garmin</option>
              <option value="oura">Oura</option>
              <option value="whoop">Whoop</option>
              <option value="apple_health">Apple Health</option>
              <option value="fitbit">Fitbit</option>
            </select>
            <input
              aria-label="Records Ingested"
              type="number"
              value={records}
              onChange={(e) => setRecords(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Sync Wearable
            </button>
          </form>

          {wb.wearableSyncs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No wearable sync records yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.wearableSyncs.map((w) => (
                <li
                  key={w.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {w.provider} ({w.records_ingested} records, {w.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteWearableSync(w.id)}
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

      {wb.activeTab === 'f43' && (
        <section aria-label="F43 Readiness & Strain" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createReadinessScore(hrvMs, rhrBpm, sleepHours);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="HRV ms"
              type="number"
              value={hrvMs}
              onChange={(e) => setHrvMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="RHR bpm"
              type="number"
              value={rhrBpm}
              onChange={(e) => setRhrBpm(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Sleep Hours"
              type="number"
              step="0.1"
              value={sleepHours}
              onChange={(e) => setSleepHours(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Log Readiness
            </button>
          </form>

          {wb.readinessScores.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No readiness and strain scores logged yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.readinessScores.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    Readiness {r.readiness_score}/100, Strain {r.strain_score} (
                    {r.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteReadinessScore(r.id)}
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

      {wb.activeTab === 'f44' && (
        <section aria-label="F44 Barcode OCR" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createBarcodeScan(gtin, productName, caloriesKcal);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Barcode GTIN"
              value={gtin}
              onChange={(e) => setGtin(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Product Name"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Calories kcal"
              type="number"
              value={caloriesKcal}
              onChange={(e) => setCaloriesKcal(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Scan Barcode
            </button>
          </form>

          {wb.barcodeScans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No barcode scans logged yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.barcodeScans.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {b.product_name} ({b.barcode_gtin}, {b.calories_kcal} kcal,{' '}
                    {b.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteBarcodeScan(b.id)}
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

      {wb.activeTab === 'f45' && (
        <section aria-label="F45 Multimodal Meal" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createMultimodalMeal(grams, mealKcal);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Estimated Grams"
              type="number"
              value={grams}
              onChange={(e) => setGrams(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Estimated kcal"
              type="number"
              value={mealKcal}
              onChange={(e) => setMealKcal(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Log Multimodal Meal
            </button>
          </form>

          {wb.multimodalMeals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No multimodal meals logged yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.multimodalMeals.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {m.input_modality} ({m.estimated_grams}g, {m.estimated_kcal}{' '}
                    kcal, {m.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteMultimodalMeal(m.id)}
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

export default Batch9ProdWorkbenchPage;
