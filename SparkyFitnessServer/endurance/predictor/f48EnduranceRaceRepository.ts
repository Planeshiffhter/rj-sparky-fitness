import { createHash } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F48_PREDICTION_ERROR_SLA_PCT = 3.0;
export const F48_MIN_GPS_PRIVACY_RADIUS_M = 200;

export type F48RaceDistance = '5k' | '10k' | 'half_marathon' | 'marathon';
export type F48TrimpSource = 'gps_pace' | 'hr_trimp_fallback';
export type F48ModelStatus =
  'calibrated' | 'indoor_fallback' | 'sla_breach' | 'deleted';

const BASE_FINISH_SECONDS: Record<F48RaceDistance, number> = {
  '5k': 1500,
  '10k': 3120,
  half_marathon: 6900,
  marathon: 14400,
};

export function computeBanisterLoadUpdate(params: {
  priorCtlScore: number;
  priorAtlScore: number;
  trimpScore: number;
}): { ctlScore: number; atlScore: number; tsbScore: number } {
  // Banister impulse-response exponential moving averages: 42-day CTL, 7-day ATL
  const ctlTau = 42;
  const atlTau = 7;
  const ctlScore =
    Math.round(
      (params.priorCtlScore +
        (params.trimpScore - params.priorCtlScore) / ctlTau) *
        100
    ) / 100;
  const atlScore =
    Math.round(
      (params.priorAtlScore +
        (params.trimpScore - params.priorAtlScore) / atlTau) *
        100
    ) / 100;
  const tsbScore = Math.round((ctlScore - atlScore) * 100) / 100;
  return { ctlScore, atlScore, tsbScore };
}

export function estimatePredictedFinishSec(params: {
  raceDistance: F48RaceDistance;
  ctlScore: number;
  tsbScore: number;
}): number {
  const baseSec = BASE_FINISH_SECONDS[params.raceDistance];
  const fitnessAdjustment = Math.min(
    0.25,
    Math.max(-0.25, params.ctlScore * 0.002)
  );
  const fatigueAdjustment = Math.min(
    0.1,
    Math.max(-0.1, params.tsbScore * 0.001)
  );
  const factor = Math.max(0.65, 1 - fitnessAdjustment - fatigueAdjustment);
  return Math.max(60, Math.round(baseSec * factor));
}

export function hashRouteDigestSha256(params: {
  rawRouteGpx?: string;
  tenantId: string;
  raceDistance: F48RaceDistance;
  isIndoorRun: boolean;
  gpsPrivacyZoneRadiusM: number;
  trimpScore: number;
}): string {
  const material = params.rawRouteGpx
    ? params.rawRouteGpx
    : JSON.stringify({
        tenantId: params.tenantId,
        raceDistance: params.raceDistance,
        isIndoorRun: params.isIndoorRun,
        gpsPrivacyZoneRadiusM: params.gpsPrivacyZoneRadiusM,
        trimpScore: params.trimpScore,
      });
  return createHash('sha256').update(material, 'utf8').digest('hex');
}

function sanitizeMetadata(
  metadata: Record<string, unknown>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (key === 'raw_route_gpx' || key === 'rawRouteGpx') {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

export interface F48EnduranceRaceRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  race_distance: F48RaceDistance;
  trimp_score: number;
  trimp_source: F48TrimpSource;
  ctl_score: number;
  atl_score: number;
  tsb_score: number;
  predicted_finish_sec: number;
  prediction_error_pct: number;
  gps_privacy_zone_radius_m: number;
  route_digest: string;
  status: F48ModelStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateEnduranceRaceInput {
  tenantId: string;
  idempotencyKey: string;
  raceDistance: F48RaceDistance;
  trimpScore: number;
  priorCtlScore: number;
  priorAtlScore: number;
  predictedFinishSec?: number;
  predictionErrorPct: number;
  isIndoorRun: boolean;
  gpsPrivacyZoneRadiusM: number;
  rawRouteGpx?: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateEnduranceRaceInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  predictedFinishSec?: number;
  predictionErrorPct?: number;
  status?: Exclude<F48ModelStatus, 'deleted'>;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class PgEnduranceRaceRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateEnduranceRaceInput): Promise<{
    item: F48EnduranceRaceRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_endurance_race_models_f48
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F48EnduranceRaceRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.prediction_error_pct < F48_PREDICTION_ERROR_SLA_PCT,
        };
      }

      const load = computeBanisterLoadUpdate({
        priorCtlScore: input.priorCtlScore,
        priorAtlScore: input.priorAtlScore,
        trimpScore: input.trimpScore,
      });
      const predictedFinishSec =
        input.predictedFinishSec ??
        estimatePredictedFinishSec({
          raceDistance: input.raceDistance,
          ctlScore: load.ctlScore,
          tsbScore: load.tsbScore,
        });
      const trimpSource: F48TrimpSource = input.isIndoorRun
        ? 'hr_trimp_fallback'
        : 'gps_pace';
      const slaMet = input.predictionErrorPct < F48_PREDICTION_ERROR_SLA_PCT;
      const status: F48ModelStatus = !slaMet
        ? 'sla_breach'
        : input.isIndoorRun
          ? 'indoor_fallback'
          : 'calibrated';

      const routeDigest = hashRouteDigestSha256({
        rawRouteGpx: input.rawRouteGpx,
        tenantId: input.tenantId,
        raceDistance: input.raceDistance,
        isIndoorRun: input.isIndoorRun,
        gpsPrivacyZoneRadiusM: input.gpsPrivacyZoneRadiusM,
        trimpScore: input.trimpScore,
      });
      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        raceDistance: input.raceDistance,
        trimpSource,
        ctlScore: load.ctlScore,
        atlScore: load.atlScore,
        tsbScore: load.tsbScore,
        predictedFinishSec,
        predictionErrorPct: input.predictionErrorPct,
        routeDigest,
        status,
      });
      const safePayload = sanitizeMetadata(input.payloadJson);

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_endurance_race_models_f48 (
           tenant_id, idempotency_key, race_distance, trimp_score, trimp_source,
           ctl_score, atl_score, tsb_score, predicted_finish_sec,
           prediction_error_pct, gps_privacy_zone_radius_m, route_digest,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 1, $14::jsonb, $15)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.raceDistance,
          input.trimpScore,
          trimpSource,
          load.ctlScore,
          load.atlScore,
          load.tsbScore,
          predictedFinishSec,
          input.predictionErrorPct,
          input.gpsPrivacyZoneRadiusM,
          routeDigest,
          status,
          JSON.stringify(safePayload),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F48EnduranceRaceRow,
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
  ): Promise<F48EnduranceRaceRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_endurance_race_models_f48
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F48EnduranceRaceRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F48EnduranceRaceRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_endurance_race_models_f48
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F48EnduranceRaceRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateEnduranceRaceInput
  ): Promise<F48EnduranceRaceRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        predictedFinishSec: input.predictedFinishSec ?? null,
        predictionErrorPct: input.predictionErrorPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_endurance_race_models_f48
         SET predicted_finish_sec = COALESCE($4, predicted_finish_sec),
             prediction_error_pct = COALESCE($5, prediction_error_pct),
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
          input.predictedFinishSec ?? null,
          input.predictionErrorPct ?? null,
          input.status ?? null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F48EnduranceRaceRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_endurance_race_models_f48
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
