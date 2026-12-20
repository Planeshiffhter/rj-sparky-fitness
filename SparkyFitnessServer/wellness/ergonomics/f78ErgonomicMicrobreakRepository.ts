import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F78_WEEKLY_DAU_SLA_PCT = 65;

export interface F78ErgonomicMicrobreakRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  drill_name: string;
  local_only_idle_detection: boolean;
  calendar_quiet_hours_respected: boolean;
  weekly_b2b_dau_pct: number;
  break_duration_seconds: number;
  drill_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateErgonomicMicrobreakInput {
  tenantId: string;
  idempotencyKey: string;
  drillName: string;
  localOnlyIdleDetection: boolean;
  calendarQuietHoursRespected: boolean;
  weeklyB2bDauPct: number;
  breakDurationSeconds: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateErgonomicMicrobreakInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  weeklyB2bDauPct?: number;
  breakDurationSeconds?: number;
  status?: 'scheduled' | 'sla_breach' | 'snoozed';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F78ErgonomicMicrobreakRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateErgonomicMicrobreakInput): Promise<{
    item: F78ErgonomicMicrobreakRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ergonomic_microbreaks_f78
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F78ErgonomicMicrobreakRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.weekly_b2b_dau_pct) >= F78_WEEKLY_DAU_SLA_PCT,
        };
      }

      const slaMet = input.weeklyB2bDauPct >= F78_WEEKLY_DAU_SLA_PCT;
      const status = slaMet ? 'scheduled' : 'sla_breach';
      const drillDigest = computeSha256Hex({
        tenantId: input.tenantId,
        drillName: input.drillName,
        localOnlyIdleDetection: input.localOnlyIdleDetection,
        calendarQuietHoursRespected: input.calendarQuietHoursRespected,
        breakDurationSeconds: input.breakDurationSeconds,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        drillDigest,
        weeklyB2bDauPct: input.weeklyB2bDauPct,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_ergonomic_microbreaks_f78 (
           tenant_id, idempotency_key, drill_name, local_only_idle_detection,
           calendar_quiet_hours_respected, weekly_b2b_dau_pct, break_duration_seconds,
           drill_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.drillName,
          input.localOnlyIdleDetection,
          input.calendarQuietHoursRespected,
          input.weeklyB2bDauPct,
          input.breakDurationSeconds,
          drillDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F78ErgonomicMicrobreakRow,
        idempotentReplay: false,
        slaMet,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F78ErgonomicMicrobreakRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ergonomic_microbreaks_f78
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F78ErgonomicMicrobreakRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F78ErgonomicMicrobreakRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ergonomic_microbreaks_f78
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F78ErgonomicMicrobreakRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateErgonomicMicrobreakInput
  ): Promise<F78ErgonomicMicrobreakRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        weeklyB2bDauPct: input.weeklyB2bDauPct ?? null,
        breakDurationSeconds: input.breakDurationSeconds ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ergonomic_microbreaks_f78
         SET weekly_b2b_dau_pct = COALESCE($4, weekly_b2b_dau_pct),
             break_duration_seconds = COALESCE($5, break_duration_seconds),
             status = COALESCE($6, status),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.weeklyB2bDauPct ?? null,
          input.breakDurationSeconds ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F78ErgonomicMicrobreakRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ergonomic_microbreaks_f78
         SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [id, tenantId]
      );
      return res.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
