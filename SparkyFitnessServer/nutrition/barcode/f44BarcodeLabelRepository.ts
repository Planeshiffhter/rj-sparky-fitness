import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F44_SCAN_SLA_MS = 400;

export type F44SourceCatalog = 'openfoodfacts' | 'usda' | 'r34_label_ocr';

export type F44ScanStatus =
  'logged' | 'ocr_fallback' | 'sla_breach' | 'deleted';

export interface F44BarcodeLabelScanRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  barcode_gtin: string;
  source_catalog: F44SourceCatalog;
  product_name: string;
  calories_kcal: number;
  protein_g: number;
  scan_latency_ms: number;
  cache_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateBarcodeLabelScanInput {
  tenantId: string;
  idempotencyKey: string;
  barcodeGtin: string;
  sourceCatalog: F44SourceCatalog;
  productName: string;
  caloriesKcal: number;
  proteinG: number;
  scanLatencyMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateBarcodeLabelScanInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  barcodeGtin?: string;
  sourceCatalog?: F44SourceCatalog;
  productName?: string;
  caloriesKcal?: number;
  proteinG?: number;
  scanLatencyMs?: number;
  status?: 'logged' | 'ocr_fallback' | 'sla_breach';
}

export function isValidGtinBarcode(code: string): boolean {
  return /^\d{8,14}$/.test(code);
}

export function computeFoodCacheDigest(input: {
  barcodeGtin: string;
  sourceCatalog: F44SourceCatalog;
  productName: string;
  caloriesKcal: number;
  proteinG: number;
}): string {
  return computeSha256Hex({
    barcodeGtin: input.barcodeGtin,
    sourceCatalog: input.sourceCatalog,
    productName: input.productName,
    caloriesKcal: input.caloriesKcal,
    proteinG: input.proteinG,
  });
}

export function deriveBarcodeScanStatus(
  scanLatencyMs: number,
  sourceCatalog: F44SourceCatalog
): 'logged' | 'ocr_fallback' | 'sla_breach' {
  if (scanLatencyMs >= F44_SCAN_SLA_MS) {
    return 'sla_breach';
  }
  if (sourceCatalog === 'r34_label_ocr') {
    return 'ocr_fallback';
  }
  return 'logged';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F44BarcodeLabelRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateBarcodeLabelScanInput): Promise<{
    item: F44BarcodeLabelScanRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barcode_label_scans_f44
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F44BarcodeLabelScanRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.scan_latency_ms < F44_SCAN_SLA_MS,
        };
      }

      const slaMet = input.scanLatencyMs < F44_SCAN_SLA_MS;
      const status = deriveBarcodeScanStatus(
        input.scanLatencyMs,
        input.sourceCatalog
      );
      const cacheDigest = computeFoodCacheDigest({
        barcodeGtin: input.barcodeGtin,
        sourceCatalog: input.sourceCatalog,
        productName: input.productName,
        caloriesKcal: input.caloriesKcal,
        proteinG: input.proteinG,
      });

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        barcodeGtin: input.barcodeGtin,
        sourceCatalog: input.sourceCatalog,
        productName: input.productName,
        caloriesKcal: input.caloriesKcal,
        proteinG: input.proteinG,
        scanLatencyMs: input.scanLatencyMs,
        cacheDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_barcode_label_scans_f44 (
           tenant_id, idempotency_key, barcode_gtin, source_catalog,
           product_name, calories_kcal, protein_g, scan_latency_ms,
           cache_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.barcodeGtin,
          input.sourceCatalog,
          input.productName,
          input.caloriesKcal,
          input.proteinG,
          input.scanLatencyMs,
          cacheDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F44BarcodeLabelScanRow,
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
  ): Promise<F44BarcodeLabelScanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barcode_label_scans_f44
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F44BarcodeLabelScanRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F44BarcodeLabelScanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_barcode_label_scans_f44
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F44BarcodeLabelScanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateBarcodeLabelScanInput
  ): Promise<F44BarcodeLabelScanRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        barcodeGtin: input.barcodeGtin ?? null,
        sourceCatalog: input.sourceCatalog ?? null,
        productName: input.productName ?? null,
        caloriesKcal: input.caloriesKcal ?? null,
        proteinG: input.proteinG ?? null,
        scanLatencyMs: input.scanLatencyMs ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_barcode_label_scans_f44
         SET barcode_gtin = COALESCE($4, barcode_gtin),
             source_catalog = COALESCE($5, source_catalog),
             product_name = COALESCE($6, product_name),
             calories_kcal = COALESCE($7, calories_kcal),
             protein_g = COALESCE($8, protein_g),
             scan_latency_ms = COALESCE($9, scan_latency_ms),
             status = COALESCE($10, status),
             audit_checksum = $11,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.barcodeGtin ?? null,
          input.sourceCatalog ?? null,
          input.productName ?? null,
          input.caloriesKcal ?? null,
          input.proteinG ?? null,
          input.scanLatencyMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F44BarcodeLabelScanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_barcode_label_scans_f44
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
