import React, { useState } from 'react';
import {
  type Batch12Tab,
  useBatch12ProdWorkbench,
} from '@/hooks/Prod/useBatch12ProdWorkbench';

const TABS: { id: Batch12Tab; label: string }[] = [
  { id: 'f56', label: 'F56 CGM Overlay' },
  { id: 'f57', label: 'F57 Voice Gym Coach' },
  { id: 'f58', label: 'F58 Barbell CV Form' },
  { id: 'f59', label: 'F59 CBT Habit Coach' },
  { id: 'f60', label: 'F60 Family Pods' },
];

const Batch12ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch12ProdWorkbench();

  const [sensorSource, setSensorSource] = useState<
    'dexcom' | 'libre' | 'r34_lab_pdf'
  >('dexcom');
  const [avgGlucose, setAvgGlucose] = useState(96.4);

  const [exerciseName, setExerciseName] = useState('Barbell Back Squat');
  const [reps, setReps] = useState(5);
  const [weightKg, setWeightKg] = useState(110);

  const [liftType, setLiftType] = useState<
    'squat' | 'bench' | 'deadlift' | 'overhead_press'
  >('squat');

  const [cueLabel, setCueLabel] = useState('Late-Night Stress Snack Cue');
  const [podName, setPodName] = useState('Weekend Trail & Meal Pod');
  const [memberCount, setMemberCount] = useState(3);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 12 (R14-F56..R14-F60)
          </h1>
          <p className="text-sm text-muted-foreground">
            CGM &amp; Blood Biomarker Overlay, Hands-Free Voice Gym Coach,
            On-Device Barbell Form Analyzer, Behavioral CBT Habit-Loop Coach,
            and Family Accountability Pods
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
          Loading Batch 12 production telemetry...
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

      <nav aria-label="Batch 12 Features" className="flex flex-wrap gap-2">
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

      {wb.activeTab === 'f56' && (
        <section aria-label="F56 CGM Overlay" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCgmOverlay(sensorSource, avgGlucose);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <select
              aria-label="Sensor Source"
              value={sensorSource}
              onChange={(e) =>
                setSensorSource(
                  e.target.value as 'dexcom' | 'libre' | 'r34_lab_pdf'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="dexcom">Dexcom</option>
              <option value="libre">Libre</option>
              <option value="r34_lab_pdf">R34 Lab PDF</option>
            </select>
            <input
              aria-label="Average Glucose mg/dL"
              type="number"
              step="0.1"
              value={avgGlucose}
              onChange={(e) => setAvgGlucose(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create CGM Overlay
            </button>
          </form>
          {wb.cgmOverlays.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No CGM biomarker overlays yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.cgmOverlays.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.sensor_source} · {item.avg_glucose_mg_dl} mg/dL ·{' '}
                    {item.time_in_range_pct}% TIR ({item.wellness_disclaimer})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCgmOverlay(item.id)}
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

      {wb.activeTab === 'f57' && (
        <section aria-label="F57 Voice Gym Coach" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createVoiceSession(exerciseName, reps, weightKg);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Exercise Name"
              type="text"
              value={exerciseName}
              onChange={(e) => setExerciseName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Reps"
              type="number"
              value={reps}
              onChange={(e) => setReps(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Weight kg"
              type="number"
              value={weightKg}
              onChange={(e) => setWeightKg(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Log Voice Set
            </button>
          </form>
          {wb.voiceSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No voice gym sessions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.voiceSessions.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.exercise_name} · {item.logged_reps}x
                    {item.logged_weight_kg}kg · {item.voice_log_latency_ms}ms (
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteVoiceSession(item.id)}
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

      {wb.activeTab === 'f58' && (
        <section aria-label="F58 Barbell CV Form" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createBarbellSession(liftType);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <select
              aria-label="Lift Type"
              value={liftType}
              onChange={(e) =>
                setLiftType(
                  e.target.value as
                    'squat' | 'bench' | 'deadlift' | 'overhead_press'
                )
              }
              className="rounded border px-2 py-1 text-sm"
            >
              <option value="squat">Squat</option>
              <option value="bench">Bench</option>
              <option value="deadlift">Deadlift</option>
              <option value="overhead_press">Overhead Press</option>
            </select>
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Analyze Barbell Form
            </button>
          </form>
          {wb.barbellSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No barbell form sessions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.barbellSessions.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.lift_type} · {item.mean_bar_velocity_mps} m/s ·{' '}
                    {item.tracking_fps} fps ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteBarbellSession(item.id)}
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

      {wb.activeTab === 'f59' && (
        <section aria-label="F59 CBT Habit Coach" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createCbtHabit(cueLabel);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-2"
          >
            <input
              aria-label="Habit Cue Label"
              type="text"
              value={cueLabel}
              onChange={(e) => setCueLabel(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create CBT Habit Loop
            </button>
          </form>
          {wb.cbtHabits.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No CBT habit loops yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.cbtHabits.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.habit_cue_label} · {item.tone_variant} · -
                    {item.weekend_binge_reduction_pct}% binge ({item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteCbtHabit(item.id)}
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

      {wb.activeTab === 'f60' && (
        <section aria-label="F60 Family Pods" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createFamilyPod(podName, memberCount);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Pod Name"
              type="text"
              value={podName}
              onChange={(e) => setPodName(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Member Count"
              type="number"
              value={memberCount}
              onChange={(e) => setMemberCount(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-primary px-3 py-1 text-sm text-primary-foreground"
            >
              Create Family Pod
            </button>
          </form>
          {wb.familyPods.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No family accountability pods yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.familyPods.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {item.pod_name} · {item.member_count}/4 seats (
                    {item.hide_weight_default ? 'weight hidden' : 'public'},{' '}
                    {item.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteFamilyPod(item.id)}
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

export default Batch12ProdWorkbenchPage;
