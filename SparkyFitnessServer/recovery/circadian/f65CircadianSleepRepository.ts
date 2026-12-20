import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F65_SLEEP_GAIN_SLA_MINUTES = 24;

export type F65ScheduleMode = 'standard' | 'shift_work' | 'jet_lag';
export type F65PlanStatus = 'optimized' | 'sla_breach' | 'archived' | 'deleted';

export interface F65CircadianSleepPlanRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  schedule_mode: F65ScheduleMode;
  timezone_shift_hours: number;
  avg_sleep_gain_minutes: number;
  light_exposure_window: string;
  local_telemetry_only: boolean;
  trend_over_absolute: boolean;
  plan_digest: string;
  status: F65PlanStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCircadianSleepPlanInput {
  tenantId: string;
  idempotencyKey: string;
  scheduleMode: F65ScheduleMode;
  timezoneShiftHours: number;
  avgSleepGainMinutes: number;
  lightExposureWindow: string;
  localTelemetryOnly: boolean;
  trendOverAbsolute: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateCircadianSleepPlanInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  avgSleepGainMinutes?: number;
  lightExposureWindow?: string;
  status?: 'optimized' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F65CircadianSleepRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateCircadianSleepPlanInput): Promise<{
    item: F65CircadianSleepPlanRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_circadian_sleep_plans_f65
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F65CircadianSleepPlanRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.avg_sleep_gain_minutes) >= F65_SLEEP_GAIN_SLA_MINUTES,
        };
      }

      const slaMet = input.avgSleepGainMinutes >= F65_SLEEP_GAIN_SLA_MINUTES;
      const status: F65PlanStatus = slaMet ? 'optimized' : 'sla_breach';
      const planDigest = computeSha256Hex({
        tenantId: input.tenantId,
        scheduleMode: input.scheduleMode,
        timezoneShiftHours: input.timezoneShiftHours,
        lightExposureWindow: input.lightExposureWindow,
        localTelemetryOnly: input.localTelemetryOnly,
        trendOverAbsolute: input.trendOverAbsolute,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        planDigest,
        avgSleepGainMinutes: input.avgSleepGainMinutes,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_circadian_sleep_plans_f65 (
           tenant_id, idempotency_key, schedule_mode, timezone_shift_hours,
           avg_sleep_gain_minutes, light_exposure_window, local_telemetry_only,
           trend_over_absolute, plan_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.scheduleMode,
          input.timezoneShiftHours,
          input.avgSleepGainMinutes,
          input.lightExposureWindow,
          input.localTelemetryOnly,
          input.trendOverAbsolute,
          planDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F65CircadianSleepPlanRow,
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
  ): Promise<F65CircadianSleepPlanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_circadian_sleep_plans_f65
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F65CircadianSleepPlanRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F65CircadianSleepPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_circadian_sleep_plans_f65
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F65CircadianSleepPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCircadianSleepPlanInput
  ): Promise<F65CircadianSleepPlanRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        avgSleepGainMinutes: input.avgSleepGainMinutes ?? null,
        lightExposureWindow: input.lightExposureWindow ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_circadian_sleep_plans_f65
         SET avg_sleep_gain_minutes = COALESCE($4, avg_sleep_gain_minutes),
             light_exposure_window = COALESCE($5, light_exposure_window),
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
          input.avgSleepGainMinutes ?? null,
          input.lightExposureWindow ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F65CircadianSleepPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_circadian_sleep_plans_f65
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
