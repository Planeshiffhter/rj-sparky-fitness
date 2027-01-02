import { useInstalledTabs } from '@/hooks/Prod/useInstalledTabs';
import { useTranslation } from 'react-i18next';
import React, { useState } from 'react';
import {
  type FeatureTabId,
  useBatch1ProdWorkbench,
} from '@/hooks/Prod/useBatch1ProdWorkbench';

const FEATURE_TABS: ReadonlyArray<{
  id: FeatureTabId;
  label: string;
  code: string;
}> = [
  { id: 'f01', code: 'R14-F01', label: 'Nutrition Logger' },
  { id: 'f02', code: 'R14-F02', label: 'Workout Planner' },
  { id: 'f03', code: 'R14-F03', label: 'Wearable Sync' },
  { id: 'f04', code: 'R14-F04', label: 'Biometric Readiness' },
  { id: 'f05', code: 'R14-F05', label: 'Coach Portals' },
];

export const Batch1ProdWorkbenchPage: React.FC = () => {
  const tabs = useInstalledTabs(FEATURE_TABS);
  const { t } = useTranslation();
  const {
    activeTab,
    loading,
    errorMessage,
    successMessage,
    health,
    nutritionLogs,
    workoutPlans,
    wearableJobs,
    biometricRecords,
    coachPortals,
    lookupMealBarcode,
    estimateMealPhoto,
    findExercises,
    reviewLoad,
    selectTab,
    refresh,
    addNutrition,
    bumpNutritionCalories,
    removeNutrition,
    addPlan,
    applyLoad,
    togglePlanStatus,
    removePlan,

    disconnectDevice,
    removeWearableJob,
    addBiometric,
    bumpBiometricHrv,
    removeBiometric,
    addPortal,
    changePortalStatus,
    removePortal,
    shareWeek,
    readPortalWeek,
  } = useBatch1ProdWorkbench(tabs[0]?.id);

  const [foodName, setFoodName] = useState<string>('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [fat, setFat] = useState('');
  const [carbs, setCarbs] = useState('');
  const [barcode, setBarcode] = useState('');
  const [meal, setMeal] = useState('breakfast');
  const [day, setDay] = useState('');
  const [missing, setMissing] = useState(false);
  const latest = React.useRef(0);
  const [photoStatus, setPhotoStatus] = useState('');
  const estimate = async (file: File) => {
    const request = ++latest.current;
    setMissing(false);
    setPhotoStatus(t('workbench.feature1.analyzing', 'Estimating meal…'));
    try {
      const result = await estimateMealPhoto(file);
      if (request !== latest.current) return;
      const { totals } = result;
      setFoodName(result.meal_summary.slice(0, 255));
      setBarcode('');
      setCalories(String(Number(totals.calories_kcal.toFixed(2))));
      setProtein(String(Number(totals.protein_g.toFixed(2))));
      setCarbs(String(Number(totals.carbs_g.toFixed(2))));
      setFat(String(Number(totals.fat_g.toFixed(2))));
      setPhotoStatus(
        t('workbench.feature1.review', 'Review the estimate before saving.') +
          ' ' +
          result.confidence_reason
      );
    } catch {
      if (request === latest.current)
        setPhotoStatus(
          t(
            'workbench.feature1.failed',
            'Could not estimate this photo. Enter your meal manually.'
          )
        );
    }
  };
  const lookup = async () => {
    setPhotoStatus('');
    const request = ++latest.current;
    setMissing(false);
    try {
      const food = await lookupMealBarcode(barcode);
      if (request !== latest.current) return;
      if (!food) {
        setMissing(true);
        return;
      }
      setFoodName(food.name);
      const source = food.default_variant;
      setCalories(String(source.calories));
      setProtein(String(source.protein));
      setCarbs(String(source.carbs));
      setFat(String(source.fat));
    } catch {
      if (request === latest.current) setMissing(true);
    }
  };
  const [planName, setPlanName] = useState<string>('');
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [choice, setChoice] = useState('');
  const [sets, setSets] = useState('3');
  const [reps, setReps] = useState('8');
  const [weight, setWeight] = useState('');
  const [pct, setPct] = useState('2.5');
  const [feedback, setFeedback] = useState('');
  const lookupId = React.useRef(0);
  async function search() {
    const id = ++lookupId.current;
    ++reviewId.current;
    setPendingLoad(null);
    setFeedback('');
    setChoices([]);
    setChoice('');
    try {
      const result = await findExercises(query.trim());
      if (id !== lookupId.current) return;
      setChoices(result.items);
      setChoice(result.items[0]?.id ?? '');
      if (!result.items.length)
        setFeedback(t('workbench.feature2.empty', 'No matching exercises.'));
    } catch {
      if (id === lookupId.current)
        setFeedback(
          t(
            'workbench.feature2.unavailable',
            'Exercise data unavailable. Try again.'
          )
        );
    }
  }
  const [pendingLoad, setPendingLoad] = useState<{
    id: string;
    version: number;
    review: string;
  } | null>(null);
  const reviewId = React.useRef(0);
  const review = async (id: string, version: number) => {
    const ticket = ++reviewId.current;
    setPendingLoad(null);
    setFeedback('');
    try {
      const result = await reviewLoad(id);
      if (ticket !== reviewId.current) return;
      if (result.items.some((item) => item.version !== version))
        throw new Error('Stale plan');
      if (
        result.items.some((item) => item.next_weight_kg > item.base_weight_kg)
      )
        setPendingLoad({ id, version, review: result.review });
      setFeedback(
        result.items
          .map(
            (item) =>
              item.exercise_name + ' ' + String(item.next_weight_kg) + ' kg'
          )
          .join(', ')
      );
    } catch {
      if (ticket !== reviewId.current) return;
      setFeedback(
        t(
          'workbench.feature2.unavailable',
          'Exercise data unavailable. Try again.'
        )
      );
    }
  };
  const [wearableProvider, setWearableProvider] = useState('');
  const visibleJobs = wearableJobs.filter(
    (job) => !wearableProvider || job.provider === wearableProvider
  );
  const [recordedDate, setRecordedDate] = useState<string>('2026-12-19');
  const [hrvMs, setHrvMs] = useState<string>('68');
  const [report, setReport] = useState<{
    id: string;
    version: number;
    message: string;
  } | null>(null);
  const viewWeek = async (id: string, scope: string, version: number) => {
    setReport(null);
    try {
      const result = await readPortalWeek(id, scope);
      if (result.report.version !== version || result.report.scope !== scope)
        throw Error('Stale report');
      setReport({
        id,
        version,
        message: t(
          'workbench.feature5.entries',
          '{{count}} entries in the week ending {{day}}',
          { count: result.report.entries, day: result.report.as_of }
        ),
      });
    } catch {
      setReport({
        id,
        version,
        message: t(
          'workbench.feature5.unavailable',
          'Report unavailable. Refresh the portal.'
        ),
      });
    }
  };
  const [portalName, setPortalName] = useState<string>('');
  const [clientEmail, setClientEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [scopes, setScopes] = useState<string[]>(['workouts:read']);
  const healthLabel = health
    ? health.degraded || health.status === 'degraded'
      ? 'Degraded'
      : 'Healthy'
    : 'Unknown';

  return (
    <main
      className="mx-auto max-w-5xl p-6 space-y-6"
      aria-label="Production Batch 1 Workbench"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">
            SparkyFitness Production Suite (Batch 1)
          </h1>
          <p className="text-sm text-muted-foreground">
            Live authenticated CRUD controls for R14-F01 through R14-F05
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            data-testid="health-badge"
            className="rounded-full border px-3 py-1 text-xs font-medium"
          >
            Status: {healthLabel}
          </span>
          <button
            type="button"
            onClick={refresh}
            className="rounded border px-3 py-1 text-sm"
          >
            Refresh
          </button>
        </div>
      </header>

      <nav
        role="tablist"
        aria-label="Batch 1 Features"
        className="flex flex-wrap gap-2"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            onClick={() => selectTab(tab.id)}
            className={`rounded px-3 py-2 text-sm font-medium border ${
              activeTab === tab.id ? 'bg-primary text-primary-foreground' : ''
            }`}
          >
            {tab.code}: {tab.label}
          </button>
        ))}
      </nav>

      {errorMessage && (
        <div
          role="alert"
          className="rounded border border-red-500 p-3 text-sm text-red-700"
        >
          {errorMessage}
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="rounded border border-green-500 p-3 text-sm text-green-700"
        >
          {successMessage}
        </div>
      )}

      {loading && (
        <p role="status" aria-live="polite" className="text-sm">
          Loading records...
        </p>
      )}

      {activeTab === 'f01' && (
        <section aria-label="Nutrition Logger Panel" className="space-y-4">
          <label className="block">
            {t(
              'workbench.feature1.photo',
              'Estimate a photo with your AI provider (JPEG, PNG or WebP, up to 6 MB)'
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void estimate(file);
              }}
            />
          </label>
          {photoStatus && <p role="status">{photoStatus}</p>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!foodName.trim()) return;
              setPhotoStatus('');
              ++latest.current;
              void addNutrition(foodName.trim(), Number(calories), {
                protein_g: Number(protein),
                fat_g: Number(fat),
                carbs_g: Number(carbs),
                barcode: barcode || undefined,
                diary: day ? { day, meal } : undefined,
              }).then((ok) => {
                if (ok) {
                  setFoodName('');
                  setBarcode('');
                  setCalories('');
                  setCarbs('');
                  setFat('');
                  setProtein('');
                  setMissing(false);
                }
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label={t('workbench.feature1.barcode', 'Barcode')}
              value={barcode}
              pattern="[0-9]{8,14}"
              onChange={(e) => {
                latest.current++;
                setBarcode(e.target.value);
                setPhotoStatus('');
                setMissing(false);
              }}
            />
            <button type="button" onClick={() => void lookup()}>
              {t('workbench.feature1.lookup', 'Look up food')}
            </button>
            {missing && (
              <p role="alert">
                {t(
                  'workbench.feature1.missing',
                  'No verified barcode match. Review the code or enter a meal manually.'
                )}
              </p>
            )}
            <label>
              {t('workbench.feature1.protein', 'Protein (g)')}
              <input
                type="number"
                min="0"
                max="1000"
                step="0.01"
                required
                value={protein}
                onChange={(e) => {
                  latest.current++;
                  setPhotoStatus('');
                  setProtein(e.target.value);
                }}
              />
            </label>
            <label>
              {t('workbench.feature1.carbs', 'Carbohydrate (g)')}
              <input
                type="number"
                min="0"
                max="2000"
                step="0.01"
                required
                value={carbs}
                onChange={(e) => {
                  latest.current++;
                  setPhotoStatus('');
                  setCarbs(e.target.value);
                }}
              />
            </label>
            <label>
              {t('workbench.feature1.fat', 'Fat (g)')}
              <input
                type="number"
                min="0"
                max="1000"
                step="0.01"
                required
                value={fat}
                onChange={(e) => {
                  latest.current++;
                  setPhotoStatus('');
                  setFat(e.target.value);
                }}
              />
            </label>
            <label>
              {t('workbench.feature1.date', 'Diary date (optional)')}
              <input
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            {day && (
              <select
                aria-label={t('workbench.feature1.meal', 'Meal')}
                value={meal}
                onChange={(e) => setMeal(e.target.value)}
              >
                <option value="breakfast">
                  {t('workbench.feature1.breakfast', 'Breakfast')}
                </option>
                <option value="lunch">
                  {t('workbench.feature1.lunch', 'Lunch')}
                </option>
                <option value="dinner">
                  {t('workbench.feature1.dinner', 'Dinner')}
                </option>
                <option value="snacks">
                  {t('workbench.feature1.snacks', 'Snacks')}
                </option>
              </select>
            )}
            <input
              required
              aria-label="Food name"
              placeholder="Food name"
              value={foodName}
              onChange={(e) => {
                latest.current++;
                setPhotoStatus('');
                setFoodName(e.target.value);
              }}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Calories"
              min="0"
              max="25000"
              step="0.01"
              required
              type="number"
              value={calories}
              onChange={(e) => {
                latest.current++;
                setPhotoStatus('');
                setCalories(e.target.value);
              }}
              className="w-28 rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Add Nutrition Log
            </button>
          </form>

          {nutritionLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No nutrition logs recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {nutritionLogs.map((log) => (
                <li
                  key={log.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{log.meal_name}</strong> — {String(log.calories)}{' '}
                    kcal (v
                    {String(log.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void bumpNutritionCalories(log)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      +50 kcal
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeNutrition(log.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'f02' && (
        <section aria-label="Workout Planner Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!planName.trim()) return;
              const exercise = choices.find((item) => item.id === choice);
              if (!exercise) return;
              void addPlan({
                plan_name: planName.trim(),
                progression_pct: Number(pct),
                exercises: [
                  {
                    exercise_key: exercise.id,
                    exercise_name: exercise.name,
                    target_sets: Number(sets),
                    target_reps: Number(reps),
                    base_weight_kg: Number(weight),
                  },
                ],
              }).then((ok) => {
                if (ok) setPlanName('');
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Workout plan name"
              placeholder="Workout plan name"
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label={t('workbench.feature2.exercise', 'Exercise')}
              minLength={2}
              required
              value={query}
              onChange={(e) => {
                lookupId.current++;
                setQuery(e.target.value);
                setChoice('');
                setChoices([]);
              }}
            />
            <button type="button" onClick={() => void search()}>
              {t('workbench.feature2.find', 'Search exercises')}
            </button>
            <select
              required
              value={choice}
              aria-label={t('workbench.feature2.exercise', 'Exercise')}
              onChange={(e) => setChoice(e.target.value)}
            >
              {choices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <label>
              {t('workbench.feature2.sets', 'Sets')}
              <input
                type="number"
                required
                min="1"
                max="20"
                value={sets}
                onChange={(e) => setSets(e.target.value)}
              />
            </label>
            <label>
              {t('workbench.feature2.reps', 'Reps')}
              <input
                type="number"
                required
                min="1"
                max="100"
                value={reps}
                onChange={(e) => setReps(e.target.value)}
              />
            </label>
            <label>
              {t('workbench.feature2.weight', 'Load (kg)')}
              <input
                type="number"
                required
                step="0.01"
                min="0"
                max="1000"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </label>
            <label>
              {t('workbench.feature2.percent', 'Progression (%)')}
              <input
                type="number"
                required
                step="0.01"
                min="0.5"
                max="50"
                value={pct}
                onChange={(e) => setPct(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Create Plan
            </button>
          </form>

          {feedback && <p role="status">{feedback}</p>}
          {workoutPlans.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No workout plans created yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {workoutPlans.map((plan) => (
                <li
                  key={plan.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{plan.plan_name}</strong> ({plan.status}, v
                    {String(plan.version)})
                  </span>
                  <div className="flex gap-2">
                    {pendingLoad?.id === plan.id &&
                      pendingLoad.version === plan.version && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ticket = ++reviewId.current;
                            setPendingLoad(null);
                            const applied = await applyLoad(
                              plan.id,
                              plan.version,
                              pendingLoad.review
                            );
                            if (ticket === reviewId.current)
                              setFeedback(
                                applied
                                  ? t(
                                      'workbench.feature2.saved',
                                      'Training loads updated.'
                                    )
                                  : t(
                                      'workbench.feature2.retry',
                                      'Review the current plan again.'
                                    )
                              );
                          }}
                        >
                          {t(
                            'workbench.feature2.apply',
                            'Apply reviewed loads'
                          )}
                        </button>
                      )}
                    {plan.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void review(plan.id, plan.version)}
                      >
                        {t('workbench.feature2.next', 'Review next load')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void togglePlanStatus(plan)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Toggle Status
                    </button>
                    <button
                      type="button"
                      onClick={() => void removePlan(plan.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'f03' && (
        <section aria-label="Wearable Sync Panel" className="space-y-4">
          <p>
            {t(
              'workbench.feature3.history',
              'Sync history from connected devices'
            )}
          </p>
          <select
            aria-label={t('workbench.feature3.provider', 'Wearable provider')}
            value={wearableProvider}
            onChange={(e) => setWearableProvider(e.target.value)}
            className="rounded border px-3 py-1.5 text-sm"
          >
            <option value="">
              {t('workbench.feature3.all', 'All providers')}
            </option>
            <option value="garmin">Garmin</option>
            <option value="apple_health">Apple Health</option>
            <option value="oura">Oura</option>
            <option value="whoop">WHOOP</option>
          </select>
          <button
            type="button"
            onClick={refresh}
            className="rounded border px-3 py-1.5"
          >
            {t('workbench.feature3.reload', 'Refresh sync history')}
          </button>
          {visibleJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No wearable sync jobs yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {visibleJobs.map((job) => (
                <li
                  key={job.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{job.provider}</strong> ({job.device_id}){' '}
                    {job.webhook_verified &&
                      t('workbench.feature3.verified', 'Verified')}{' '}
                    · {job.records_ingested}{' '}
                    {t('workbench.feature3.records', 'records')} — {job.status}{' '}
                    (v
                    {String(job.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            t(
                              'workbench.feature3.confirm',
                              'Disconnect this device and remove its sync history?'
                            )
                          )
                        )
                          void disconnectDevice(job);
                      }}
                    >
                      {t('workbench.feature3.disconnect', 'Disconnect device')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeWearableJob(job.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'f04' && (
        <section aria-label="Biometric Readiness Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addBiometric(recordedDate, Number(hrvMs) || 60);
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Recorded date"
              type="date"
              value={recordedDate}
              onChange={(e) => setRecordedDate(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="HRV milliseconds"
              type="number"
              value={hrvMs}
              onChange={(e) => setHrvMs(e.target.value)}
              className="w-28 rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Log Biometric Readiness
            </button>
          </form>

          {biometricRecords.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No biometric readiness entries yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {biometricRecords.map((rec) => (
                <li
                  key={rec.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{rec.recorded_date}</strong> — HRV{' '}
                    {String(rec.hrv_ms)} ms, Score {String(rec.readiness_score)}{' '}
                    (v{String(rec.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void bumpBiometricHrv(rec)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      +5 ms HRV
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeBiometric(rec.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'f05' && (
        <section aria-label="Coach Portals Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!portalName.trim()) return;
              void addPortal(
                portalName.trim(),
                clientEmail.trim(),
                notes.trim(),
                scopes
              ).then((ok) => {
                if (ok) {
                  setPortalName('');
                  setClientEmail('');
                  setNotes('');
                  setScopes(['workouts:read']);
                }
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Portal name"
              required
              minLength={2}
              maxLength={120}
              placeholder="Portal name"
              value={portalName}
              onChange={(e) => setPortalName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              type="email"
              aria-label={t('workbench.feature5.email', 'Client email')}
              placeholder={t('workbench.feature5.email', 'Client email')}
              required
              value={clientEmail}
              onChange={(e) => setClientEmail(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <textarea
              aria-label={t('workbench.feature5.notes', 'Coach notes')}
              placeholder={t('workbench.feature5.notes', 'Coach notes')}
              required
              maxLength={4000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <fieldset className="flex flex-wrap gap-3">
              <legend>
                {t('workbench.feature5.allow', 'Allow read access')}
              </legend>
              {[
                'workouts:read',
                'nutrition:read',
                'sleep:read',
                'checkins:read',
              ].map((scope) => (
                <label key={scope}>
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    required={scopes.length === 0}
                    onChange={(e) =>
                      setScopes(
                        e.target.checked
                          ? [...scopes, scope]
                          : scopes.filter((s) => s !== scope)
                      )
                    }
                  />
                  {scope}
                </label>
              ))}
            </fieldset>
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Create Portal
            </button>
          </form>

          {coachPortals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No coach portals configured yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {coachPortals.map((portal) => (
                <li
                  key={portal.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{portal.portal_name}</strong> ({portal.status}, v
                    {String(portal.version)}) {portal.scopes.join(', ')}
                  </span>
                  <div className="flex gap-2">
                    {portal.can_share && portal.status === 'active' && (
                      <div>
                        <p>
                          {t(
                            'workbench.feature5.week',
                            'Share one seven-day entry count with coach {{coach}}. This replaces the previous report.',
                            { coach: portal.coach_actor_id }
                          )}
                        </p>
                        {portal.scopes.map((scope) => (
                          <button
                            key={scope}
                            type="button"
                            className="rounded border p-2"
                            onClick={() => {
                              setReport(null);
                              void shareWeek(portal, scope);
                            }}
                          >
                            {t(
                              'workbench.feature5.share',
                              'Share {{scope}} count',
                              { scope }
                            )}
                          </button>
                        ))}
                        {portal.shared_scope && (
                          <button
                            type="button"
                            onClick={() => {
                              setReport(null);
                              void shareWeek(portal, null);
                            }}
                          >
                            {t('workbench.feature5.withdraw', 'Stop sharing')}
                          </button>
                        )}
                      </div>
                    )}
                    {portal.status === 'active' && portal.shared_scope && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            void viewWeek(
                              portal.id,
                              portal.shared_scope!,
                              portal.version
                            )
                          }
                        >
                          {t(
                            'workbench.feature5.view',
                            'View {{scope}} report',
                            { scope: portal.shared_scope }
                          )}
                        </button>
                        {report?.id === portal.id &&
                          report.version === portal.version && (
                            <p role="status">{report.message}</p>
                          )}
                      </div>
                    )}
                    {!portal.can_share && portal.status !== 'revoked' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void changePortalStatus(
                              portal,
                              portal.status === 'active' ? 'paused' : 'active'
                            )
                          }
                          className="rounded border px-2 py-1 text-xs"
                        >
                          {portal.status === 'active'
                            ? t('workbench.feature5.pause', 'Pause')
                            : t('workbench.feature5.resume', 'Resume')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                t(
                                  'workbench.feature5.confirm',
                                  'Permanently revoke this portal?'
                                )
                              )
                            )
                              void changePortalStatus(portal, 'revoked');
                          }}
                          className="rounded border px-2 py-1 text-xs"
                        >
                          {t('workbench.feature5.revoke', 'Revoke')}
                        </button>
                      </>
                    )}
                    {!portal.can_share && (
                      <button
                        type="button"
                        onClick={() => void removePortal(portal.id)}
                        className="rounded border px-2 py-1 text-xs"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
};

export default Batch1ProdWorkbenchPage;
