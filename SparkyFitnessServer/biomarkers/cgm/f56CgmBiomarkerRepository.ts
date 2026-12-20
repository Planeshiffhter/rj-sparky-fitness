import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F56_LAB_UPLOAD_CONV_SLA_PCT = 45;
export const F56_WELLNESS_DISCLAIMER = 'non_medical_wellness_only';

export interface F56CgmBiomarkerOverlayRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  sensor_source: string;
  avg_glucose_mg_dl: number;
  time_in_range_pct: number;
  lab_upload_conv_pct: number;
  e2ee_cipher_algo: string;
  wellness_disclaimer: string;
  biomarker_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCgmBiomarkerInput {
  tenantId: string;
  idempotencyKey: string;
  sensorSource: 'dexcom' | 'libre' | 'r34_lab_pdf';
  avgGlucoseMgDl: number;
  timeInRangePct: number;
  labUploadConvPct: number;
  e2eeCipherAlgo: 'AES-256-GCM';
  ciphertextB64: string;
  ivB64: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateCgmBiomarkerInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  timeInRangePct?: number;
  labUploadConvPct?: number;
  status?: 'correlated' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F56CgmBiomarkerRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateCgmBiomarkerInput): Promise<{
    item: F56CgmBiomarkerOverlayRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cgm_biomarker_overlays_f56
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F56CgmBiomarkerOverlayRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.lab_upload_conv_pct) > F56_LAB_UPLOAD_CONV_SLA_PCT,
        };
      }

      const slaMet = input.labUploadConvPct > F56_LAB_UPLOAD_CONV_SLA_PCT;
      const status = slaMet ? 'correlated' : 'sla_breach';
      const biomarkerDigest = computeSha256Hex({
        tenantId: input.tenantId,
        sensorSource: input.sensorSource,
        e2eeCipherAlgo: input.e2eeCipherAlgo,
        cipherEnvelope: `${input.ciphertextB64}:${input.ivB64}`,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        biomarkerDigest,
        avgGlucoseMgDl: input.avgGlucoseMgDl,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_cgm_biomarker_overlays_f56 (
           tenant_id, idempotency_key, sensor_source, avg_glucose_mg_dl,
           time_in_range_pct, lab_upload_conv_pct, e2ee_cipher_algo,
           wellness_disclaimer, biomarker_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.sensorSource,
          input.avgGlucoseMgDl,
          input.timeInRangePct,
          input.labUploadConvPct,
          input.e2eeCipherAlgo,
          F56_WELLNESS_DISCLAIMER,
          biomarkerDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F56CgmBiomarkerOverlayRow,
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
  ): Promise<F56CgmBiomarkerOverlayRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cgm_biomarker_overlays_f56
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F56CgmBiomarkerOverlayRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F56CgmBiomarkerOverlayRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cgm_biomarker_overlays_f56
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F56CgmBiomarkerOverlayRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCgmBiomarkerInput
  ): Promise<F56CgmBiomarkerOverlayRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        timeInRangePct: input.timeInRangePct ?? null,
        labUploadConvPct: input.labUploadConvPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cgm_biomarker_overlays_f56
         SET time_in_range_pct = COALESCE($4, time_in_range_pct),
             lab_upload_conv_pct = COALESCE($5, lab_upload_conv_pct),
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
          input.timeInRangePct ?? null,
          input.labUploadConvPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F56CgmBiomarkerOverlayRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cgm_biomarker_overlays_f56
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
