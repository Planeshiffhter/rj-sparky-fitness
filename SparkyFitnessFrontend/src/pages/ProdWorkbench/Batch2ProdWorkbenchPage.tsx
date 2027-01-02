import { useInstalledTabs } from '@/hooks/Prod/useInstalledTabs';
import { useTranslation } from 'react-i18next';
import React, { useState } from 'react';
import {
  type Batch2TabId,
  useBatch2ProdWorkbench,
} from '@/hooks/Prod/useBatch2ProdWorkbench';

const TABS: ReadonlyArray<{ id: Batch2TabId; code: string; label: string }> = [
  { id: 'f06', code: 'R14-F06', label: 'Habit Streaks' },
  { id: 'f07', code: 'R14-F07', label: 'Offline Workouts' },
  { id: 'f08', code: 'R14-F08', label: 'ZK Health Vault' },
  { id: 'f09', code: 'R14-F09', label: 'ReBAC Isolation' },
  { id: 'f10', code: 'R14-F10', label: 'AI Router & DLP' },
];

export const Batch2ProdWorkbenchPage: React.FC = () => {
  const tabs = useInstalledTabs(TABS);
  const { t } = useTranslation();
  const wb = useBatch2ProdWorkbench(tabs[0]?.id);
  const [habitName, setHabitName] = useState('');
  const [deviceId, setDeviceId] = useState('ios-device-01');
  const [workoutTitle, setWorkoutTitle] = useState('');
  const [vaultLabel, setVaultLabel] = useState('');
  const [secretPayload, setSecretPayload] = useState('');
  const [objectId, setObjectId] = useState('');
  const [objectType, setObjectType] = useState('workout_plan');
  const [relation, setRelation] = useState('read');
  const [effect, setEffect] = useState<'allow' | 'deny'>('allow');
  const [subjectId, setSubjectId] = useState('');
  const [budget, setBudget] = useState('2000');
  const [routing, setRouting] = useState(false);
  const [promptText, setPromptText] = useState('');

  const healthLabel = wb.health
    ? wb.health.degraded || wb.health.status === 'degraded'
      ? 'Degraded'
      : 'Healthy'
    : 'Unknown';

  return (
    <main
      className="mx-auto max-w-5xl p-6 space-y-6"
      aria-label="Production Batch 2 Workbench"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">
            SparkyFitness Production Suite (Batch 2)
          </h1>
          <p className="text-sm text-muted-foreground">
            Live authenticated CRUD controls for R14-F06 through R14-F10
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            data-testid="batch2-health-badge"
            className="rounded-full border px-3 py-1 text-xs font-medium"
          >
            Status: {healthLabel}
          </span>
          <button
            type="button"
            onClick={wb.refresh}
            className="rounded border px-3 py-1 text-sm"
          >
            Refresh
          </button>
        </div>
      </header>

      <nav
        role="tablist"
        aria-label="Batch 2 Features"
        className="flex flex-wrap gap-2"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={wb.activeTab === tab.id}
            onClick={() => wb.selectTab(tab.id)}
            className={`rounded px-3 py-2 text-sm font-medium border ${
              wb.activeTab === tab.id
                ? 'bg-primary text-primary-foreground'
                : ''
            }`}
          >
            {tab.code}: {tab.label}
          </button>
        ))}
      </nav>

      {wb.errorMessage && (
        <div
          role="alert"
          className="rounded border border-red-500 p-3 text-sm text-red-700"
        >
          {wb.errorMessage}
        </div>
      )}

      {wb.successMessage && (
        <div
          role="status"
          className="rounded border border-green-500 p-3 text-sm text-green-700"
        >
          {wb.successMessage}
        </div>
      )}

      {wb.loading && (
        <p role="status" aria-live="polite" className="text-sm">
          Loading Batch 2 records...
        </p>
      )}

      {wb.activeTab === 'f06' && (
        <section aria-label="Habit Streaks Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!habitName.trim()) return;
              void wb.addStreak(habitName.trim(), 1).then((ok) => {
                if (ok) setHabitName('');
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Habit name"
              placeholder="Habit name"
              value={habitName}
              onChange={(e) => setHabitName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Add Habit Streak
            </button>
          </form>
          {wb.streaks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No habit streaks recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.streaks.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.habit_name}</strong> —{' '}
                    {String(row.current_streak)}d (v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.incrementStreak(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      +1 Day
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeStreak(row.id)}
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

      {wb.activeTab === 'f07' && (
        <section aria-label="Offline Workouts Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!workoutTitle.trim()) return;
              void wb
                .addOfflineJob(deviceId, workoutTitle.trim())
                .then((ok) => {
                  if (ok) setWorkoutTitle('');
                });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Device ID"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Workout title"
              placeholder="Offline workout title"
              value={workoutTitle}
              onChange={(e) => setWorkoutTitle(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Queue Offline Workout
            </button>
          </form>
          {wb.offlineJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No offline workouts queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.offlineJobs.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.workout_title}</strong> ({row.sync_status}, v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.markOfflineSynced(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark Synced
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeOfflineJob(row.id)}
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

      {wb.activeTab === 'f08' && (
        <section aria-label="ZK Health Vault Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!vaultLabel.trim() || !secretPayload.trim()) return;
              void wb
                .addVaultEntry(vaultLabel.trim(), secretPayload.trim())
                .then((ok) => {
                  if (ok) {
                    setVaultLabel('');
                    setSecretPayload('');
                  }
                });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Vault label"
              placeholder="Vault label"
              value={vaultLabel}
              onChange={(e) => setVaultLabel(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Secret payload"
              type="password"
              placeholder="Sensitive health note"
              value={secretPayload}
              onChange={(e) => setSecretPayload(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Seal Entry
            </button>
          </form>
          {wb.vaultEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sealed vault entries yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.vaultEntries.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.vault_label}</strong> ({row.status}, kv
                    {String(row.key_version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.rotateVaultEntry(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Rotate Key
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeVaultEntry(row.id)}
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

      {wb.activeTab === 'f09' && (
        <section aria-label="ReBAC Isolation Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!objectId.trim() || !subjectId.trim()) return;
              void wb.addRebacPolicy(
                objectId.trim(),
                relation,
                subjectId.trim(),
                objectType,
                effect
              );
            }}
            className="flex flex-wrap gap-2"
          >
            <select
              aria-label={t('workbench.feature9.resource', 'Resource type')}
              value={objectType}
              onChange={(e) => {
                setObjectType(e.target.value);
                setObjectId('');
              }}
            >
              <option value="workout_plan">
                {t('workbench.feature9.workout', 'Workout plan')}
              </option>
              <option value="fitness_feature">
                {t('workbench.feature9.feature', 'Feature')}
              </option>
            </select>
            <select
              aria-label={t('workbench.feature9.relation', 'Permission')}
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
            >
              <option value="read">
                {t('workbench.feature9.read', 'Read')}
              </option>
              <option value="write">
                {t('workbench.feature9.write', 'Write')}
              </option>
            </select>
            <select
              aria-label={t('workbench.feature9.effect', 'Effect')}
              value={effect}
              onChange={(e) =>
                setEffect(e.target.value === 'deny' ? 'deny' : 'allow')
              }
            >
              <option value="allow">
                {t('workbench.feature9.allow', 'Allow')}
              </option>
              <option value="deny">
                {t('workbench.feature9.deny', 'Deny')}
              </option>
            </select>
            <input
              required
              maxLength={128}
              placeholder={
                objectType === 'fitness_feature'
                  ? 'f05, f49, f61, f64'
                  : undefined
              }
              aria-label="Object ID"
              value={objectId}
              onChange={(e) => setObjectId(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Subject ID"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Add ReBAC Tuple
            </button>
          </form>
          {wb.rebacPolicies.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No ReBAC policies configured yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.rebacPolicies.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>
                      {row.object_type}:{row.object_id}#{row.relation}@
                      {row.subject_id}
                    </strong>{' '}
                    ({row.effect}, {row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="rounded border px-2 py-1 text-xs"
                      onClick={() => void wb.checkAccess(row)}
                    >
                      {t('workbench.feature9.check', 'Check access')}
                    </button>
                    {row.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void wb.revokeRebacPolicy(row)}
                        className="rounded border px-2 py-1 text-xs"
                      >
                        Revoke
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void wb.removeRebacPolicy(row.id)}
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

      {wb.activeTab === 'f10' && (
        <section aria-label="AI Router DLP Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!promptText.trim() || routing) return;
              setRouting(true);
              void wb
                .addAiTrace('nutrition', promptText.trim(), Number(budget))
                .then((ok) => {
                  if (ok) setPromptText('');
                })
                .finally(() => setRouting(false));
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="AI prompt"
              maxLength={16000}
              required
              placeholder="Enter a nutrition question"
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <label>
              {t('workbench.feature10.budget', 'Maximum cost in microdollars')}
              <input
                type="number"
                required
                min="50"
                max="1000000"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
              />
            </label>
            <p>
              {t(
                'workbench.feature10.notice',
                'Only send information you can share with the configured AI provider. Omit personal details.'
              )}
            </p>
            {routing ? (
              <span role="status">
                {t('workbench.feature10.routing', 'Routing request…')}
              </span>
            ) : (
              <button type="submit" className="rounded border px-4 py-1.5">
                {t('workbench.feature10.route', 'Route AI Request')}
              </button>
            )}
          </form>
          {wb.aiTraces.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No AI routing traces recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.aiTraces.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.selected_model}</strong> — redactions:{' '}
                    {String(row.pii_redaction_count)} ({row.status})
                    {row.answer && <span className="block">{row.answer}</span>}
                    {row.metadata_json?.cost_microusd !== undefined && (
                      <span className="block">
                        {t('workbench.feature10.cost', 'Cost in microdollars')}{' '}
                        {row.metadata_json.cost_microusd}
                      </span>
                    )}
                  </span>
                  <div className="flex gap-2">
                    {row.metadata_json?.reviewed ? (
                      <span>
                        {t('workbench.feature10.reviewed', 'Reviewed')}
                      </span>
                    ) : (
                      row.status !== 'routing' && (
                        <button
                          type="button"
                          onClick={() => void wb.reviewAiTrace(row)}
                          className="rounded border px-2 py-1 text-xs"
                        >
                          {t('workbench.feature10.review', 'Mark reviewed')}
                        </button>
                      )
                    )}{' '}
                    <button
                      type="button"
                      onClick={() => void wb.removeAiTrace(row.id)}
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
    </main>
  );
};

export default Batch2ProdWorkbenchPage;
