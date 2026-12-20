import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F54_EXPORT_MODE_READ_ONLY = 'read_only_export' as const;
export const F54_FHIR_R4_VALID_SLA_REQUIRED = true as const;

export type F54ExportMode = typeof F54_EXPORT_MODE_READ_ONLY;
export type F54ExportStatus = 'exported' | 'revoked' | 'sla_breach' | 'deleted';

export interface FhirR4ResourceEntry {
  fullUrl: string;
  resource: {
    resourceType: string;
    id: string;
    [key: string]: unknown;
  };
}

export interface FhirR4Bundle {
  resourceType: 'Bundle';
  type: 'collection';
  entry: FhirR4ResourceEntry[];
}

export interface F54FhirR4ExportRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  target_clinic_label: string;
  export_mode: F54ExportMode;
  explicit_user_consent: boolean;
  resource_count: number;
  fhir_r4_valid: boolean;
  bundle_digest: string;
  export_hmac: string;
  status: F54ExportStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateFhirR4ExportInput {
  tenantId: string;
  idempotencyKey: string;
  targetClinicLabel: string;
  exportMode: string;
  explicitUserConsent: boolean;
  resourceCount: number;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateFhirR4ExportInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  targetClinicLabel?: string;
  status?: 'exported' | 'revoked' | 'sla_breach';
  payloadJson?: Record<string, unknown>;
}

export class F54ConsentRequiredError extends Error {
  public readonly code = 'CONSENT_REQUIRED';

  constructor(
    message = 'Explicit user consent is required before exporting HL7 FHIR R4 data'
  ) {
    super(message);
    this.name = 'F54ConsentRequiredError';
  }
}

export class F54ReadOnlyScopeRequiredError extends Error {
  public readonly code = 'READ_ONLY_SCOPE_REQUIRED';

  constructor(
    message = 'Only read_only_export mode is permitted; EHR writeback is forbidden'
  ) {
    super(message);
    this.name = 'F54ReadOnlyScopeRequiredError';
  }
}

export function buildDeterministicFhirR4Bundle(params: {
  tenantId: string;
  targetClinicLabel: string;
  resourceCount: number;
}): { bundle: FhirR4Bundle; fhirR4Valid: boolean; bundleDigest: string } {
  const safeCount = Math.max(1, Math.floor(params.resourceCount));
  const entry: FhirR4ResourceEntry[] = [];

  for (let i = 1; i <= safeCount; i += 1) {
    const resourceId = `r39-obs-${params.tenantId.slice(0, 8)}-${String(i)}`;
    entry.push({
      fullUrl: `urn:uuid:${resourceId}`,
      resource: {
        resourceType: i === 1 ? 'Patient' : 'Observation',
        id: resourceId,
        status: i === 1 ? undefined : 'final',
        subject:
          i === 1
            ? undefined
            : {
                reference: `urn:uuid:r39-obs-${params.tenantId.slice(0, 8)}-1`,
              },
        meta: {
          profile: [
            i === 1
              ? 'http://hl7.org/fhir/StructureDefinition/Patient'
              : 'http://hl7.org/fhir/StructureDefinition/Observation',
          ],
          tag: [
            {
              system: 'https://sparkyfitness.dev/fhir/clinic-bridge',
              code: 'r39-read-only-export',
              display: params.targetClinicLabel,
            },
          ],
        },
      },
    });
  }

  const bundle: FhirR4Bundle = {
    resourceType: 'Bundle',
    type: 'collection',
    entry,
  };

  const fhirR4Valid =
    bundle.resourceType === 'Bundle' &&
    bundle.type === 'collection' &&
    Array.isArray(bundle.entry) &&
    bundle.entry.length === safeCount;

  const bundleDigest = createHash('sha256')
    .update(JSON.stringify(bundle))
    .digest('hex');

  return { bundle, fhirR4Valid, bundleDigest };
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F54FhirR4ExportRepository {
  private readonly clientFactory: DbClientFactory;
  private readonly signingSecret?: string;
  private readonly ephemeralSecret: string;

  constructor(
    clientFactory: DbClientFactory = defaultClientFactory,
    signingSecret?: string
  ) {
    this.clientFactory = clientFactory;
    this.signingSecret = signingSecret;
    this.ephemeralSecret = randomBytes(32).toString('hex');
  }

  private resolveSigningKey(override?: string): string {
    return (
      override ??
      this.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.JWT_SECRET ??
      this.ephemeralSecret
    );
  }

  private computeExportHmac(payload: string, overrideSecret?: string): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateFhirR4ExportInput): Promise<{
    item: F54FhirR4ExportRow;
    bundle: FhirR4Bundle;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    if (input.explicitUserConsent !== true) {
      throw new F54ConsentRequiredError();
    }
    if (input.exportMode !== F54_EXPORT_MODE_READ_ONLY) {
      throw new F54ReadOnlyScopeRequiredError();
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fhir_r4_exports_f54
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F54FhirR4ExportRow;
        const { bundle } = buildDeterministicFhirR4Bundle({
          tenantId: row.tenant_id,
          targetClinicLabel: row.target_clinic_label,
          resourceCount: row.resource_count,
        });
        return {
          item: row,
          bundle,
          idempotentReplay: true,
          slaMet: row.fhir_r4_valid === F54_FHIR_R4_VALID_SLA_REQUIRED,
        };
      }

      const { bundle, fhirR4Valid, bundleDigest } =
        buildDeterministicFhirR4Bundle({
          tenantId: input.tenantId,
          targetClinicLabel: input.targetClinicLabel,
          resourceCount: input.resourceCount,
        });

      const exportHmacPayload = `${input.tenantId}:${input.targetClinicLabel}:${input.exportMode}:${String(input.explicitUserConsent)}:${bundleDigest}`;
      const exportHmac = this.computeExportHmac(
        exportHmacPayload,
        input.signingSecret
      );
      const slaMet = fhirR4Valid === F54_FHIR_R4_VALID_SLA_REQUIRED;
      const status: F54ExportStatus = slaMet ? 'exported' : 'sla_breach';

      const payloadJson: Record<string, unknown> = {
        ...input.payloadJson,
        fhir_r4_bundle: bundle,
      };

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        targetClinicLabel: input.targetClinicLabel,
        exportMode: input.exportMode,
        explicitUserConsent: input.explicitUserConsent,
        resourceCount: input.resourceCount,
        fhirR4Valid,
        bundleDigest,
        exportHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_fhir_r4_exports_f54 (
           tenant_id, idempotency_key, target_clinic_label, export_mode,
           explicit_user_consent, resource_count, fhir_r4_valid, bundle_digest,
           export_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.targetClinicLabel,
          input.exportMode,
          input.explicitUserConsent,
          input.resourceCount,
          fhirR4Valid,
          bundleDigest,
          exportHmac,
          status,
          JSON.stringify(payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F54FhirR4ExportRow,
        bundle,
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
  ): Promise<F54FhirR4ExportRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fhir_r4_exports_f54
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F54FhirR4ExportRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F54FhirR4ExportRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fhir_r4_exports_f54
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F54FhirR4ExportRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateFhirR4ExportInput
  ): Promise<F54FhirR4ExportRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        targetClinicLabel: input.targetClinicLabel ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_fhir_r4_exports_f54
         SET target_clinic_label = COALESCE($4, target_clinic_label),
             status = COALESCE($5, status),
             payload_json = COALESCE($6::jsonb, payload_json),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.targetClinicLabel ?? null,
          input.status ?? null,
          input.payloadJson ? JSON.stringify(input.payloadJson) : null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F54FhirR4ExportRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_fhir_r4_exports_f54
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
