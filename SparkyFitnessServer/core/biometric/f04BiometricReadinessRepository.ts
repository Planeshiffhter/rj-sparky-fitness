import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getClient } from '../../db/poolManager.js';
import { computeSha256Hex } from '../prod/batch1Runtime.js';
import { personalReadiness, type Night } from './personalReadiness.js';

export type Observation = Night & { notes?: string | null };
type Score = Observation & {
  tenant_id: string;
  id: string;
  version: number;
  readiness_score: number | null;
  readiness_band: string | null;
  audit_checksum: string;
  missing_reason: string | null;
};
const columns = `id, tenant_id, actor_id, to_char(recorded_date,'YYYY-MM-DD') AS recorded_date, device_id,
 hrv_ms::float8, resting_hr_bpm::float8, sleep_hours::float8, readiness_score, readiness_band, notes,
 latency_ms, audit_checksum, version, status, created_at, updated_at,
 payload_json->'assessment'->>'missing_reason' AS missing_reason,
 payload_json->'assessment' AS assessment`;
const table = 'public.r14_f04_biometric_readiness';
export class NightConflict extends Error {}
async function transact<T>(tenant: string, fn: (db: PoolClient) => Promise<T>) {
  const db = await getClient(tenant);
  try {
    await db.query('BEGIN');
    // Keep the history read, the changed night and every affected score atomic.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 4))', [
      tenant,
    ]);
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

async function byId(db: PoolClient, tenant: string, id: string) {
  const { rows } = await db.query<Score>(
    `SELECT ${columns} FROM ${table} WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`,
    [tenant, id]
  );
  return rows[0] ?? null;
}

// One observation can affect seven recent nights and 28 baseline nights.
// Read at most 69 rows per change and write only changed assessments.
async function recalculate(
  db: PoolClient,
  tenant: string,
  night: Night,
  insertId?: string
) {
  const { rows } = await db.query<Score>(
    `SELECT ${columns} FROM ${table}
 WHERE tenant_id=$1 AND device_id=$2 AND deleted_at IS NULL
 AND recorded_date BETWEEN $3::date - 34 AND $3::date + 34 ORDER BY recorded_date DESC`,
    [tenant, night.device_id, night.recorded_date]
  );
  for (const row of rows) {
    if (row.recorded_date < night.recorded_date) continue;
    const result = personalReadiness(row, rows);
    const checksum = computeSha256Hex([
      tenant,
      row.id,
      row.recorded_date,
      row.device_id,
      row.hrv_ms,
      row.resting_hr_bpm,
      row.sleep_hours,
      row.notes,
      result,
    ]);
    if (checksum === row.audit_checksum) continue;
    await db.query(
      `UPDATE ${table} SET readiness_score=$3,readiness_band=$4,
   status=$5, audit_checksum=$6, payload_json=jsonb_set(payload_json,'{assessment}',$7::jsonb),
   version=version+$8,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [
        tenant,
        row.id,
        result.score,
        result.level,
        result.score === null ? 'learning' : 'computed',
        checksum,
        JSON.stringify(result),
        row.id === insertId ? 0 : 1,
      ]
    );
  }
}

export class F04BiometricReadinessRepository {
  // Only the newest signed sleep duration for this local wake date is
  // offered. Never interpret instantaneous pulse as resting heart rate.
  async sleepSample(
    tenant: string,
    input: { provider: string; device_id: string; day: string; zone: string }
  ) {
    const db: PoolClient = await getClient(tenant);
    try {
      const { rows } = await db.query<{
        sleep_hours: number;
        observed_at: string;
      }>(
        `SELECT round((s->>'value')::numeric/60,2)::float8 AS sleep_hours,s->>'observed_at' AS observed_at
     FROM public.r14_f03_wearable_sync_jobs j CROSS JOIN LATERAL jsonb_array_elements(j.payload_json->'samples') s
     WHERE j.tenant_id=$1 AND j.provider=$2 AND j.payload_json->>'device_id'=$3
     AND j.webhook_verified AND j.status='completed' AND j.deleted_at IS NULL AND j.payload_json->>'disconnected' IS DISTINCT FROM 'true'
     AND s->>'metric'='sleep_minutes' AND (s->>'value')::numeric BETWEEN 0 AND 1440
     AND ((s->>'observed_at')::timestamptz AT TIME ZONE $4)::date=$5::date
     ORDER BY j.created_at DESC,(s->>'observed_at')::timestamptz DESC,s->>'sample_id' DESC LIMIT 1`,
        [tenant, input.provider, input.device_id, input.zone, input.day]
      );
      return rows[0] ?? null;
    } finally {
      db.release();
    }
  }
  async createScore(
    tenant: string,
    actor: string,
    data: Observation,
    key: string
  ) {
    return transact(tenant, async (db) => {
      const hash = computeSha256Hex([tenant, actor, data]);
      const existing = await db.query<{
        id: string;
        hash: string;
        removed: boolean;
      }>(
        `SELECT id,payload_json->>'request_hash' AS hash,deleted_at IS NOT NULL AS removed FROM ${table} WHERE tenant_id=$1 AND idempotency_key=$2`,
        [tenant, key]
      );
      const saved = existing.rows[0];
      if (saved) {
        if (saved.hash !== hash || saved.removed) throw new NightConflict();
        const record = await byId(db, tenant, saved.id);
        if (!record) throw new NightConflict();
        return { record, replayed: true };
      }
      const id = randomUUID(),
        start = performance.now();
      const inserted = await db.query(
        `INSERT INTO ${table}
 (id,tenant_id,actor_id,idempotency_key,recorded_date,device_id,hrv_ms,resting_hr_bpm,sleep_hours,notes,payload_json,audit_checksum)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`,
        [
          id,
          tenant,
          actor,
          key,
          data.recorded_date,
          data.device_id,
          data.hrv_ms,
          data.resting_hr_bpm,
          data.sleep_hours,
          data.notes ?? null,
          JSON.stringify({ request_hash: hash }),
          hash,
        ]
      );
      if (!inserted.rowCount) throw new NightConflict();
      await recalculate(db, tenant, data, id);
      await db.query(
        `UPDATE ${table} SET latency_ms=$3 WHERE tenant_id=$1 AND id=$2`,
        [tenant, id, Math.round(performance.now() - start)]
      );
      const record = await byId(db, tenant, id);
      if (!record) throw new Error('New observation unavailable');
      return { record, replayed: false };
    });
  }
  async listScores(tenant: string, limit = 100) {
    const db: PoolClient = await getClient(tenant);
    try {
      return (
        await db.query<Score>(
          `SELECT ${columns} FROM ${table} WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY recorded_date DESC NULLS LAST, id DESC LIMIT $2`,
          [tenant, limit]
        )
      ).rows;
    } finally {
      db.release();
    }
  }
  async getScoreById(tenant: string, id: string) {
    const db = await getClient(tenant);
    try {
      return await byId(db, tenant, id);
    } finally {
      db.release();
    }
  }
  async updateScore(
    tenant: string,
    id: string,
    patch: Partial<Omit<Observation, 'device_id' | 'recorded_date'>> & {
      expected_version: number;
    }
  ) {
    return transact(tenant, async (db) => {
      const current = await byId(db, tenant, id);
      if (!current) return null;
      if (!current.recorded_date || current.version !== patch.expected_version)
        throw new NightConflict();
      const row = { ...current, ...patch };
      const changed = await db.query(
        `UPDATE ${table} SET hrv_ms=$3,resting_hr_bpm=$4,sleep_hours=$5,notes=$6 WHERE tenant_id=$1 AND id=$2 AND version=$7 AND deleted_at IS NULL`,
        [
          tenant,
          id,
          row.hrv_ms,
          row.resting_hr_bpm,
          row.sleep_hours,
          row.notes,
          row.expected_version,
        ]
      );
      if (!changed.rowCount) throw new NightConflict();
      await recalculate(db, tenant, row);
      return byId(db, tenant, id);
    });
  }
  async softDeleteScore(tenant: string, id: string) {
    return transact(tenant, async (db) => {
      const row = await byId(db, tenant, id);
      if (!row) return false;
      await db.query(
        `UPDATE ${table} SET deleted_at=NOW(),updated_at=NOW(),status='deleted',version=version+1,audit_checksum=$3 WHERE tenant_id=$1 AND id=$2`,
        [tenant, id, computeSha256Hex([row.audit_checksum, 'deleted'])]
      );
      if (row.recorded_date) await recalculate(db, tenant, row);
      return true;
    });
  }
}
