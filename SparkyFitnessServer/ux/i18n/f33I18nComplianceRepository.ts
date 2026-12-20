import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F33_MAX_BUNDLE_GZIP_BYTES = 15_360;

const RTL_LOCALE_PREFIXES = ['ar', 'he', 'fa', 'ur'] as const;

export function deriveLocaleDirection(
  localeCode: string,
  override?: 'ltr' | 'rtl'
): 'ltr' | 'rtl' {
  if (override === 'ltr' || override === 'rtl') {
    return override;
  }
  const normalized = localeCode.trim().toLowerCase();
  const base = normalized.split(/[-_]/)[0] ?? normalized;
  return (RTL_LOCALE_PREFIXES as readonly string[]).includes(base)
    ? 'rtl'
    : 'ltr';
}

export interface F33I18nOverrideBundleRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  locale_code: string;
  direction: string;
  region_compliance_profile: string;
  bundle_gzip_bytes: number;
  bundle_sha256: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateI18nBundleInput {
  tenantId: string;
  idempotencyKey: string;
  localeCode: string;
  direction?: 'ltr' | 'rtl';
  regionComplianceProfile: string;
  bundleGzipBytes: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateI18nBundleInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: 'published' | 'sla_breach' | 'draft';
  direction?: 'ltr' | 'rtl';
  regionComplianceProfile?: string;
  bundleGzipBytes?: number;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F33I18nComplianceRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateI18nBundleInput): Promise<{
    item: F33I18nOverrideBundleRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_i18n_override_bundles_f33
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F33I18nOverrideBundleRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.bundle_gzip_bytes < F33_MAX_BUNDLE_GZIP_BYTES,
        };
      }

      const normalizedLocale = input.localeCode.trim();
      const direction = deriveLocaleDirection(
        normalizedLocale,
        input.direction
      );
      const bundleSha256 = computeSha256Hex({
        localeCode: normalizedLocale,
        direction,
        regionComplianceProfile: input.regionComplianceProfile,
        payloadJson: input.payloadJson,
      });
      const slaMet = input.bundleGzipBytes < F33_MAX_BUNDLE_GZIP_BYTES;
      const status = slaMet ? 'published' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        localeCode: normalizedLocale,
        direction,
        regionComplianceProfile: input.regionComplianceProfile,
        bundleGzipBytes: input.bundleGzipBytes,
        bundleSha256,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_i18n_override_bundles_f33 (
           tenant_id, idempotency_key, locale_code, direction,
           region_compliance_profile, bundle_gzip_bytes, bundle_sha256,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          normalizedLocale,
          direction,
          input.regionComplianceProfile,
          input.bundleGzipBytes,
          bundleSha256,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F33I18nOverrideBundleRow,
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
  ): Promise<F33I18nOverrideBundleRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_i18n_override_bundles_f33
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F33I18nOverrideBundleRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F33I18nOverrideBundleRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_i18n_override_bundles_f33
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F33I18nOverrideBundleRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateI18nBundleInput
  ): Promise<F33I18nOverrideBundleRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        status: input.status ?? null,
        direction: input.direction ?? null,
        regionComplianceProfile: input.regionComplianceProfile ?? null,
        bundleGzipBytes: input.bundleGzipBytes ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_i18n_override_bundles_f33
         SET status = COALESCE($4, status),
             direction = COALESCE($5, direction),
             region_compliance_profile = COALESCE($6, region_compliance_profile),
             bundle_gzip_bytes = COALESCE($7, bundle_gzip_bytes),
             audit_checksum = $8,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.status ?? null,
          input.direction ?? null,
          input.regionComplianceProfile ?? null,
          input.bundleGzipBytes ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F33I18nOverrideBundleRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_i18n_override_bundles_f33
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
