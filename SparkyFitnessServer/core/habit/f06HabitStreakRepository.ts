import type { PoolClient } from 'pg';
import { computeSha256Hex } from '../prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';
export interface F06HabitStreakRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  habit_name: string;
  category: string;
  current_streak: number;
  longest_streak: number;
  coaching_prompt: string;
  rrf_score: number;
  status: string;
  version: number;
  payload_json: { days: string[]; timezone: string; digest: string };
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export function computeRrfCoachingScore(
  currentStreak: number,
  longestStreak: number,
  adherenceRank = 1,
  recencyRank = 1
): number {
  const k = 60;
  const baseRrf =
    1 / (k + Math.max(1, adherenceRank)) + 1 / (k + Math.max(1, recencyRank));
  const momentumBoost =
    longestStreak > 0
      ? Math.min(1, currentStreak / Math.max(1, longestStreak))
      : 0;
  return Number((baseRrf * 100 + momentumBoost * 25).toFixed(4));
}

export function localDay(timeZone: string, at = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
export function progress(days: string[], today: string) {
  let run = 0,
    best = 0,
    last = 0;
  for (const day of [...new Set(days)].sort()) {
    const stamp = Date.parse(day);
    run = stamp - last === 86400000 ? run + 1 : 1;
    last = stamp;
    best = Math.max(best, run);
  }
  const current = Date.parse(today) - last <= 86400000 ? run : 0;
  return {
    current_streak: current,
    longest_streak: best,
    rrf_score: computeRrfCoachingScore(current, best),
    coaching_prompt:
      current === 0
        ? 'Restart with one small step today.'
        : days.includes(today)
          ? 'Well done. Plan the next check-in for tomorrow.'
          : 'Keep your routine going with a check-in today.',
  };
}
export function present(row: F06HabitStreakRow) {
  const { id, habit_name, category, status, version } = row;
  const { days = [], timezone = 'UTC' } = row.payload_json;
  const today = localDay(timezone);
  return {
    id,
    habit_name,
    category,
    status,
    version,
    days,
    timezone,
    today,
    ...progress(days, today),
  };
}
export async function streakQuery(
  tenant: string,
  sql: string,
  args: unknown[] = []
) {
  const c: PoolClient = await getClient(tenant);
  try {
    return (await c.query<F06HabitStreakRow>(sql, [tenant, ...args])).rows;
  } finally {
    c.release();
  }
}
export async function createHabit(
  tenant: string,
  key: string,
  data: { habit_name: string; category: string; timezone: string }
) {
  const digest = computeSha256Hex(data);
  const today = localDay(data.timezone);
  const payload = { digest, days: [today], timezone: data.timezone };
  const stats = progress(payload.days, today);
  const [row] = await streakQuery(
    tenant,
    `INSERT INTO public.r14_f06_habit_streaks
(tenant_id,idempotency_key,habit_name,category,payload_json,audit_checksum,current_streak,longest_streak,rrf_score,coaching_prompt)
VALUES($1,$2,$3,$4,$5,$6,1,1,$7,$8) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING *`,
    [
      key,
      data.habit_name,
      data.category,
      payload,
      computeSha256Hex(payload),
      stats.rrf_score,
      stats.coaching_prompt,
    ]
  );
  if (row) return { item: present(row), idempotent_replay: false };
  const [old] = await streakQuery(
    tenant,
    'SELECT * FROM public.r14_f06_habit_streaks WHERE tenant_id=$1 AND idempotency_key=$2 AND deleted_at IS NULL',
    [key]
  );
  return old?.payload_json.digest === digest
    ? { item: present(old), idempotent_replay: true }
    : null;
}
export async function changeHabit(
  row: F06HabitStreakRow,
  days: string[],
  status: string
) {
  const payload = { ...row.payload_json, days };
  const stats = progress(days, localDay(payload.timezone));
  const [updated] = await streakQuery(
    row.tenant_id,
    'UPDATE public.r14_f06_habit_streaks SET payload_json=$4,status=$5,current_streak=$6,longest_streak=$7,rrf_score=$8,coaching_prompt=$9,audit_checksum=$10,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND version=$3 AND deleted_at IS NULL RETURNING *',
    [
      row.id,
      row.version,
      payload,
      status,
      stats.current_streak,
      stats.longest_streak,
      stats.rrf_score,
      stats.coaching_prompt,
      computeSha256Hex([payload, status]),
    ]
  );
  return updated && present(updated);
}
