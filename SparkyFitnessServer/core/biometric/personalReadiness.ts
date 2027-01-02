import {
  computeReadiness,
  MIN_RECENT_NIGHTS,
  RECENT_NIGHTS,
  BAND_MIN_NIGHTS,
} from '@workspace/shared';

export interface Night {
  recorded_date: string;
  device_id: string;
  hrv_ms: number;
  resting_hr_bpm: number;
  sleep_hours: number;
}
const mean = (values: number[]) =>
  values.reduce((sum, x) => sum + x, 0) / values.length;
function vital(baseline: number[], recent: number[], logarithmic: boolean) {
  if (!baseline.length || !recent.length) return null;
  const ordered = [...baseline].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const median =
    ordered.length % 2
      ? ordered[middle]
      : (ordered[middle - 1] + ordered[middle]) / 2;
  const series = logarithmic ? baseline.map((x) => Math.log(x)) : baseline;
  const avg = mean(series);
  const spread =
    series.length > 1
      ? Math.sqrt(
          series.reduce((sum, n) => sum + (n - avg) ** 2, 0) /
            (series.length - 1)
        )
      : null;
  return {
    baseline: median,
    nights: baseline.length,
    spread,
    current: logarithmic
      ? Math.exp(mean(recent.map((x) => Math.log(x))))
      : mean(recent),
    recentNights: recent.length,
    lastNight: recent[0],
  };
}

// Date-only values represent the local morning of waking. Calendar subtraction
// cannot lose a night at a daylight saving transition.
export function personalReadiness(target: Night, history: readonly Night[]) {
  const recent: Night[] = [],
    prior: Night[] = [];
  const start = Date.parse(target.recorded_date);
  for (const night of history) {
    if (night.device_id !== target.device_id) continue;
    const distance = (start - Date.parse(night.recorded_date)) / 86400000;
    if (distance >= 0 && distance < RECENT_NIGHTS) recent.push(night);
    else if (distance >= RECENT_NIGHTS && distance < RECENT_NIGHTS + 28)
      prior.push(night);
  }
  recent.sort((a, b) => b.recorded_date.localeCompare(a.recorded_date));
  const result = computeReadiness({
    fitnessFatigue: { points: [], today: null, status: 'noData' },
    sleepHours: recent.length ? mean(recent.map((x) => x.sleep_hours)) : null,
    hrv: vital(
      prior.map((x) => x.hrv_ms),
      recent.map((x) => x.hrv_ms),
      true
    ),
    restingHeartRate: vital(
      prior.map((x) => x.resting_hr_bpm),
      recent.map((x) => x.resting_hr_bpm),
      false
    ),
  });
  return {
    score: result.score,
    level: result.level,
    factors: result.factors,
    recent_nights: recent.length,
    baseline_nights: prior.length,
    missing_reason:
      prior.length < BAND_MIN_NIGHTS
        ? 'baseline'
        : recent.length < MIN_RECENT_NIGHTS
          ? 'recent'
          : null,
  };
}
