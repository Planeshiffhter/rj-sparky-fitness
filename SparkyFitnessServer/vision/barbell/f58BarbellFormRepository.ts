import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F58_MIN_FRAMING_CONFIDENCE_PCT = 70;
export const F58_MIN_TRACKING_FPS = 30;

export type F58LiftType = 'squat' | 'bench' | 'deadlift' | 'overhead_press';
export type F58SessionStatus =
  'analyzed' | 'sla_breach' | 'needs_reframe' | 'deleted';

export interface F58BarbellFormSessionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  lift_type: F58LiftType;
  mean_bar_velocity_mps: number;
  bar_path_deviation_mm: number;
  tracking_fps: number;
  framing_confidence_pct: number;
  on_device_only: boolean;
  kinematics_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateBarbellFormSessionInput {
  tenantId: string;
  idempotencyKey: string;
  liftType: F58LiftType;
  meanBarVelocityMps: number;
  barPathDeviationMm: number;
  trackingFps: number;
  framingConfidencePct: number;
  onDeviceOnly: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateBarbellFormSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  meanBarVelocityMps?: number;
  barPathDeviationMm?: number;
  trackingFps?: number;
  framingConfidencePct?: number;
  status?: 'analyzed' | 'sla_breach' | 'needs_reframe';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F58BarbellFormRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateBarbellFormSessionInput): Promise<{
    item: F58BarbellFormSessionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barbell_form_sessions_f58
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F58BarbellFormSessionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.tracking_fps) >= F58_MIN_TRACKING_FPS,
        };
      }

      const slaMet = input.trackingFps >= F58_MIN_TRACKING_FPS;
      const status: F58SessionStatus = slaMet ? 'analyzed' : 'sla_breach';
      const kinematicsDigest = computeSha256Hex({
        tenantId: input.tenantId,
        liftType: input.liftType,
        meanBarVelocityMps: input.meanBarVelocityMps,
        barPathDeviationMm: input.barPathDeviationMm,
        trackingFps: input.trackingFps,
        framingConfidencePct: input.framingConfidencePct,
        onDeviceOnly: input.onDeviceOnly,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        kinematicsDigest,
        trackingFps: input.trackingFps,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_barbell_form_sessions_f58 (
           tenant_id, idempotency_key, lift_type, mean_bar_velocity_mps,
           bar_path_deviation_mm, tracking_fps, framing_confidence_pct,
           on_device_only, kinematics_digest, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.liftType,
          input.meanBarVelocityMps,
          input.barPathDeviationMm,
          input.trackingFps,
          input.framingConfidencePct,
          input.onDeviceOnly,
          kinematicsDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F58BarbellFormSessionRow,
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
  ): Promise<F58BarbellFormSessionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barbell_form_sessions_f58
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F58BarbellFormSessionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F58BarbellFormSessionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barbell_form_sessions_f58
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F58BarbellFormSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateBarbellFormSessionInput
  ): Promise<F58BarbellFormSessionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        meanBarVelocityMps: input.meanBarVelocityMps ?? null,
        barPathDeviationMm: input.barPathDeviationMm ?? null,
        trackingFps: input.trackingFps ?? null,
        framingConfidencePct: input.framingConfidencePct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_barbell_form_sessions_f58
         SET mean_bar_velocity_mps = COALESCE($4, mean_bar_velocity_mps),
             bar_path_deviation_mm = COALESCE($5, bar_path_deviation_mm),
             tracking_fps = COALESCE($6, tracking_fps),
             framing_confidence_pct = COALESCE($7, framing_confidence_pct),
             status = COALESCE($8, status),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.meanBarVelocityMps ?? null,
          input.barPathDeviationMm ?? null,
          input.trackingFps ?? null,
          input.framingConfidencePct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F58BarbellFormSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_barbell_form_sessions_f58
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
