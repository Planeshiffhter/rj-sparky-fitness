import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  loadSleepSample,
  type useBatch1ProdWorkbench,
} from '@/hooks/Prod/useBatch1ProdWorkbench';

type Workbench = ReturnType<typeof useBatch1ProdWorkbench>;
type RecordRow = Workbench['biometricRecords'][number];
interface Props {
  records: RecordRow[];
  save: Workbench['saveBiometric'];
  remove: Workbench['removeBiometric'];
}
export function ReadinessPanel({ records, save, remove }: Props) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [lookup, setLookup] = useState('');
  const ticket = useRef(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ payload: string; key: string } | null>(null);
  return (
    <section aria-label="Biometric Readiness Panel" className="space-y-4">
      <p>
        {t(
          'workbench.feature4.explanation',
          'Recovery is an estimate based on your own nights. Use the local date you woke up and the same device name each time.'
        )}
      </p>
      <form
        onChange={() => {
          ticket.current++;
          setLookup('');
        }}
        key={editing?.id ?? 'new'}
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          const form = e.currentTarget,
            data = new FormData(form);
          const input = {
            recorded_date: String(data.get('day')),
            device_id: String(data.get('device')).trim(),
            hrv_ms: Number(data.get('hrv')),
            resting_hr_bpm: Number(data.get('pulse')),
            sleep_hours: Number(data.get('sleep')),
          };
          const payload = JSON.stringify(input);
          if (pending.current?.payload !== payload)
            pending.current = { payload, key: crypto.randomUUID() };
          setSaving(true);
          try {
            if (await save(input, editing, pending.current.key)) {
              pending.current = null;
              form.reset();
              setEditing(null);
            }
          } finally {
            setSaving(false);
          }
        }}
      >
        <label>
          {t('workbench.feature4.date', 'Wake date')}
          <input
            className="block rounded border p-2"
            name="day"
            type="date"
            required
            readOnly={!!editing}
            defaultValue={editing?.recorded_date}
          />
        </label>
        <label>
          {t('workbench.feature4.device', 'Device')}
          <input
            className="block rounded border p-2"
            name="device"
            required
            maxLength={128}
            defaultValue={editing?.device_id ?? 'manual'}
            readOnly={!!editing}
          />
        </label>
        <label>
          {t('workbench.feature4.hrv', 'HRV (ms)')}
          <input
            className="block rounded border p-2"
            name="hrv"
            type="number"
            required
            min={10}
            max={250}
            step="0.01"
            defaultValue={editing?.hrv_ms}
          />
        </label>
        <label>
          {t('workbench.feature4.rest', 'Resting heart rate (bpm)')}
          <input
            className="block rounded border p-2"
            name="pulse"
            type="number"
            required
            min={30}
            max={140}
            step="0.01"
            defaultValue={editing?.resting_hr_bpm}
          />
        </label>
        <div>
          <select
            aria-label={t('workbench.feature4.provider', 'Sleep source')}
            name="provider"
          >
            <option value="garmin">Garmin</option>
            <option value="apple_health">Apple Health</option>
            <option value="oura">Oura</option>
            <option value="whoop">WHOOP</option>
          </select>
          <button
            type="button"
            className="rounded border p-2"
            onClick={async (e) => {
              const form = e.currentTarget.form;
              if (!form) return;
              const data = new FormData(form),
                request = ++ticket.current;
              const field = form.elements.namedItem('sleep');
              try {
                const result = await loadSleepSample({
                  day: String(data.get('day')),
                  device_id: String(data.get('device')).trim(),
                  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  provider: String(data.get('provider')),
                });
                if (
                  request !== ticket.current ||
                  !form.isConnected ||
                  !(field instanceof HTMLInputElement)
                )
                  return;
                field.value = String(result.sleep_hours);
                setLookup(
                  t(
                    'workbench.feature4.reviewSleep',
                    'Review the imported hours before saving.'
                  )
                );
              } catch {
                if (request === ticket.current)
                  setLookup(
                    t(
                      'workbench.feature4.noSleep',
                      'No verified sleep available. Check the wake date and device.'
                    )
                  );
              }
            }}
          >
            {t('workbench.feature4.importSleep', 'Load sleep from device')}
          </button>
          {lookup && <p role="status">{lookup}</p>}
        </div>
        <label>
          {t('workbench.feature4.sleep', 'Hours asleep')}
          <input
            className="block rounded border p-2"
            name="sleep"
            type="number"
            required
            min={0}
            max={24}
            step="0.01"
            defaultValue={editing?.sleep_hours}
          />
        </label>
        <div>
          {saving ? (
            <p role="status">
              {t('workbench.feature4.saving', 'Saving night…')}
            </p>
          ) : (
            <button className="rounded border px-3 py-2" type="submit">
              {editing
                ? t('workbench.feature4.correct', 'Save correction')
                : t('workbench.feature4.save', 'Save night')}
            </button>
          )}
          {editing && (
            <button
              type="button"
              className="p-2"
              onClick={() => setEditing(null)}
            >
              {t('workbench.feature4.cancel', 'Cancel')}
            </button>
          )}
        </div>
      </form>
      {!records.length && (
        <p>{t('workbench.feature4.empty', 'No nights recorded yet.')}</p>
      )}
      <ul>
        {records.map((row) => (
          <li key={row.id} className="space-y-1 border-t py-3">
            <strong>
              {row.recorded_date ??
                t('workbench.feature4.legacy', 'Previous record')}{' '}
              {row.device_id}
            </strong>
            <p>
              {row.readiness_score === null
                ? row.missing_reason === 'recent'
                  ? t(
                      'workbench.feature4.recent',
                      'Record at least 3 nights in the most recent week.'
                    )
                  : t(
                      'workbench.feature4.baseline',
                      'Learning your baseline. Record 14 nights before the most recent week.'
                    )
                : t('workbench.feature4.score', 'Recovery {{score}} / 100', {
                    score: row.readiness_score,
                  })}
            </p>
            <p>
              {row.hrv_ms} ms · {row.resting_hr_bpm} bpm · {row.sleep_hours} h
            </p>
            {row.recorded_date && (
              <button
                type="button"
                className="rounded border p-2"
                onClick={() => setEditing(row)}
              >
                {t('workbench.feature4.edit', 'Correct night')}
              </button>
            )}
            <button
              className="p-2"
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      'workbench.feature4.confirm',
                      'Delete this night and update later scores?'
                    )
                  )
                ) {
                  if (editing?.id === row.id) setEditing(null);
                  void remove(row.id);
                }
              }}
            >
              {t('workbench.feature4.delete', 'Delete night')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
