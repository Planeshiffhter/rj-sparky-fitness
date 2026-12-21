import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F45_LOG_LATENCY_SLA_MS = 8000;

export type F45InputModality = 'plate_photo' | 'voice_r10' | 'hybrid';

export type F45MealLogStatus = 'logged' | 'sla_breach' | 'deleted';

export interface F45MultimodalMealLogRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  input_modality: F45InputModality;
  locale_code: string;
  estimated_grams: number;
  estimated_kcal: number;
  log_latency_ms: number;
  ephemeral_media_purged: boolean;
  media_sha256: string;
  status: F45MealLogStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateMultimodalMealLogInput {
  tenantId: string;
  idempotencyKey: string;
  inputModality: F45InputModality;
  localeCode: string;
  estimatedGrams: number;
  estimatedKcal: number;
  logLatencyMs: number;
  ephemeralMediaPurged: boolean;
  mediaRef: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateMultimodalMealLogInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  inputModality?: F45InputModality;
  localeCode?: string;
  estimatedGrams?: number;
  estimatedKcal?: number;
  logLatencyMs?: number;
  ephemeralMediaPurged?: boolean;
  mediaRef?: string;
  status?: Exclude<F45MealLogStatus, 'deleted'>;
}

export function isLogLatencySlaMet(logLatencyMs: number): boolean {
  return logLatencyMs < F45_LOG_LATENCY_SLA_MS;
}

export function computeMediaSha256(mediaRef: string): string {
  return computeSha256Hex(mediaRef);
}

function resolveMealLogStatus(logLatencyMs: number): F45MealLogStatus {
  return logLatencyMs >= F45_LOG_LATENCY_SLA_MS ? 'sla_breach' : 'logged';
}

function sanitizePayloadJson(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'media_ref' || key === 'mediaRef') continue;
    sanitized[key] = value;
  }
  return sanitized;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F45MultimodalMealRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateMultimodalMealLogInput): Promise<{
    item: F45MultimodalMealLogRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_multimodal_meal_logs_f45
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F45MultimodalMealLogRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isLogLatencySlaMet(row.log_latency_ms),
        };
      }

      const slaMet = isLogLatencySlaMet(input.logLatencyMs);
      const status = resolveMealLogStatus(input.logLatencyMs);
      const mediaSha256 = computeMediaSha256(input.mediaRef);
      const sanitizedPayload = sanitizePayloadJson(input.payloadJson);
      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        inputModality: input.inputModality,
        localeCode: input.localeCode,
        estimatedGrams: input.estimatedGrams,
        estimatedKcal: input.estimatedKcal,
        logLatencyMs: input.logLatencyMs,
        ephemeralMediaPurged: input.ephemeralMediaPurged,
        mediaSha256,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_multimodal_meal_logs_f45 (
           tenant_id, idempotency_key, input_modality, locale_code,
           estimated_grams, estimated_kcal, log_latency_ms,
           ephemeral_media_purged, media_sha256, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.inputModality,
          input.localeCode,
          input.estimatedGrams,
          input.estimatedKcal,
          input.logLatencyMs,
          input.ephemeralMediaPurged,
          mediaSha256,
          status,
          JSON.stringify(sanitizedPayload),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F45MultimodalMealLogRow,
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
  ): Promise<F45MultimodalMealLogRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_multimodal_meal_logs_f45
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F45MultimodalMealLogRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F45MultimodalMealLogRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_multimodal_meal_logs_f45
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F45MultimodalMealLogRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateMultimodalMealLogInput
  ): Promise<F45MultimodalMealLogRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const nextStatus =
        input.status ??
        (input.logLatencyMs !== undefined
          ? resolveMealLogStatus(input.logLatencyMs)
          : undefined);

      const mediaSha256 =
        input.mediaRef !== undefined
          ? computeMediaSha256(input.mediaRef)
          : null;

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        inputModality: input.inputModality ?? null,
        localeCode: input.localeCode ?? null,
        estimatedGrams: input.estimatedGrams ?? null,
        estimatedKcal: input.estimatedKcal ?? null,
        logLatencyMs: input.logLatencyMs ?? null,
        ephemeralMediaPurged: input.ephemeralMediaPurged ?? null,
        mediaSha256,
        status: nextStatus ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_multimodal_meal_logs_f45
         SET input_modality = COALESCE($4, input_modality),
             locale_code = COALESCE($5, locale_code),
             estimated_grams = COALESCE($6, estimated_grams),
             estimated_kcal = COALESCE($7, estimated_kcal),
             log_latency_ms = COALESCE($8, log_latency_ms),
             ephemeral_media_purged = COALESCE($9, ephemeral_media_purged),
             media_sha256 = COALESCE($10, media_sha256),
             status = COALESCE($11, status),
             audit_checksum = $12,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.inputModality ?? null,
          input.localeCode ?? null,
          input.estimatedGrams ?? null,
          input.estimatedKcal ?? null,
          input.logLatencyMs ?? null,
          input.ephemeralMediaPurged ?? null,
          mediaSha256,
          nextStatus ?? null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F45MultimodalMealLogRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_multimodal_meal_logs_f45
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
