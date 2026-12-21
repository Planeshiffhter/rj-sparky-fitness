import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const PDF_A_RENDER_SLA_P95_MS = 900;

export type PdfExportJobStatus =
  'queued' | 'rendering' | 'completed' | 'failed' | 'deleted';

export interface F24PdfReportExportRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  template_id: string;
  pdfa_profile: string;
  artifact_sha256: string;
  render_p95_ms: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePdfReportExportInput {
  tenantId: string;
  idempotencyKey: string;
  templateId: string;
  pdfaProfile: string;
  renderP95Ms: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdatePdfReportExportInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  templateId?: string;
  pdfaProfile?: string;
  renderP95Ms?: number;
  status?: string;
  payloadJson?: Record<string, unknown>;
}

export function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeJson(record[key]);
    }
    return sorted;
  }
  return value;
}

export function buildCanonicalManifest(
  templateId: string,
  pdfaProfile: string,
  payloadJson: Record<string, unknown>
): string {
  const canonicalPayload = JSON.stringify(canonicalizeJson(payloadJson));
  return [
    '<!DOCTYPE html>',
    `<html data-template-id="${templateId}" data-pdfa-profile="${pdfaProfile}">`,
    `<body><script type="application/json" id="f24-ast">${canonicalPayload}</script></body>`,
    '</html>',
  ].join('');
}

export function computeArtifactSha256(
  templateId: string,
  pdfaProfile: string,
  payloadJson: Record<string, unknown>
): string {
  return computeSha256Hex(
    buildCanonicalManifest(templateId, pdfaProfile, payloadJson)
  );
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F24PdfReportExportRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreatePdfReportExportInput): Promise<{
    item: F24PdfReportExportRow;
    idempotentReplay: boolean;
    manifest: string;
    slaCompliant: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_document_export_jobs_f24
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F24PdfReportExportRow;
        const manifest = buildCanonicalManifest(
          row.template_id,
          row.pdfa_profile,
          row.payload_json
        );
        return {
          item: row,
          idempotentReplay: true,
          manifest,
          slaCompliant: row.render_p95_ms < PDF_A_RENDER_SLA_P95_MS,
        };
      }

      const canonicalPayload = canonicalizeJson(input.payloadJson) as Record<
        string,
        unknown
      >;
      const manifest = buildCanonicalManifest(
        input.templateId,
        input.pdfaProfile,
        canonicalPayload
      );
      const artifactSha256 = computeSha256Hex(manifest);
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        templateId: input.templateId,
        pdfaProfile: input.pdfaProfile,
        artifactSha256,
        renderP95Ms: input.renderP95Ms,
        payloadJson: canonicalPayload,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_document_export_jobs_f24 (
           tenant_id, idempotency_key, template_id, pdfa_profile,
           artifact_sha256, render_p95_ms, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'queued', 1, $7::jsonb, $8)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.templateId,
          input.pdfaProfile,
          artifactSha256,
          input.renderP95Ms,
          JSON.stringify(canonicalPayload),
          checksum,
        ]
      );

      const item = inserted.rows[0] as unknown as F24PdfReportExportRow;
      return {
        item,
        idempotentReplay: false,
        manifest,
        slaCompliant: item.render_p95_ms < PDF_A_RENDER_SLA_P95_MS,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F24PdfReportExportRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_document_export_jobs_f24
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F24PdfReportExportRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F24PdfReportExportRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_document_export_jobs_f24
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F24PdfReportExportRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdatePdfReportExportInput
  ): Promise<F24PdfReportExportRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const canonicalPayload = input.payloadJson
        ? (canonicalizeJson(input.payloadJson) as Record<string, unknown>)
        : null;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        templateId: input.templateId ?? null,
        pdfaProfile: input.pdfaProfile ?? null,
        renderP95Ms: input.renderP95Ms ?? null,
        status: input.status ?? null,
        payloadJson: canonicalPayload,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_document_export_jobs_f24
         SET template_id = COALESCE($4, template_id),
             pdfa_profile = COALESCE($5, pdfa_profile),
             render_p95_ms = COALESCE($6, render_p95_ms),
             status = COALESCE($7, status),
             payload_json = COALESCE($8::jsonb, payload_json),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.templateId ?? null,
          input.pdfaProfile ?? null,
          input.renderP95Ms ?? null,
          input.status ?? null,
          canonicalPayload ? JSON.stringify(canonicalPayload) : null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F24PdfReportExportRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_document_export_jobs_f24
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
