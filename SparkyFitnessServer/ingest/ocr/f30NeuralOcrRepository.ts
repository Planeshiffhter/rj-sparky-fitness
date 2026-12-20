import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type OcrEngine = 'tesseract' | 'surya' | 'paddle' | 'minicpm-v';
export type OcrJobStatus =
  'queued' | 'completed' | 'escalated' | 'failed' | 'deleted';

export const CPU_FAST_PATH_MS_PER_PAGE_SLA = 180;

export interface F30OcrExtractionJobRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  ocr_engine: OcrEngine;
  source_sha256: string;
  confidence_score: number;
  page_count: number;
  ms_per_page: number;
  status: OcrJobStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateOcrExtractionJobInput {
  tenantId: string;
  idempotencyKey: string;
  sourceRef: string;
  confidenceScore: number;
  pageCount: number;
  msPerPage: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateOcrExtractionJobInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  confidenceScore?: number;
  msPerPage?: number;
  status?: Exclude<OcrJobStatus, 'deleted'>;
}

export function routeOcrEngine(confidenceScore: number): OcrEngine {
  if (confidenceScore >= 90) return 'tesseract';
  if (confidenceScore >= 75) return 'surya';
  if (confidenceScore >= 60) return 'paddle';
  return 'minicpm-v';
}

export function deriveOcrJobStatus(confidenceScore: number): OcrJobStatus {
  return confidenceScore < 60 ? 'escalated' : 'completed';
}

export function isCpuFastPathSlaMet(msPerPage: number): boolean {
  return msPerPage < CPU_FAST_PATH_MS_PER_PAGE_SLA;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F30NeuralOcrRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateOcrExtractionJobInput): Promise<{
    item: F30OcrExtractionJobRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F30OcrExtractionJobRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isCpuFastPathSlaMet(row.ms_per_page),
        };
      }

      const ocrEngine = routeOcrEngine(input.confidenceScore);
      const status = deriveOcrJobStatus(input.confidenceScore);
      const slaMet = isCpuFastPathSlaMet(input.msPerPage);
      const sourceSha256 = computeSha256Hex({
        tenantId: input.tenantId,
        sourceRef: input.sourceRef,
        pageCount: input.pageCount,
        payloadJson: input.payloadJson,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        ocrEngine,
        sourceSha256,
        confidenceScore: input.confidenceScore,
        pageCount: input.pageCount,
        msPerPage: input.msPerPage,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_ocr_extraction_jobs_f30 (
           tenant_id, idempotency_key, ocr_engine, source_sha256,
           confidence_score, page_count, ms_per_page, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          ocrEngine,
          sourceSha256,
          input.confidenceScore,
          input.pageCount,
          input.msPerPage,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F30OcrExtractionJobRow,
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
  ): Promise<F30OcrExtractionJobRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F30OcrExtractionJobRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F30OcrExtractionJobRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ocr_extraction_jobs_f30
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F30OcrExtractionJobRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateOcrExtractionJobInput
  ): Promise<F30OcrExtractionJobRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const routedEngine =
        input.confidenceScore !== undefined
          ? routeOcrEngine(input.confidenceScore)
          : null;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        ocrEngine: routedEngine,
        confidenceScore: input.confidenceScore ?? null,
        msPerPage: input.msPerPage ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ocr_extraction_jobs_f30
         SET ocr_engine = COALESCE($4, ocr_engine),
             confidence_score = COALESCE($5, confidence_score),
             ms_per_page = COALESCE($6, ms_per_page),
             status = COALESCE($7, status),
             audit_checksum = $8,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          routedEngine,
          input.confidenceScore ?? null,
          input.msPerPage ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F30OcrExtractionJobRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ocr_extraction_jobs_f30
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
