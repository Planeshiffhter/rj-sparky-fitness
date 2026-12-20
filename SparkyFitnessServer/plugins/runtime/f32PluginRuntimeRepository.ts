import {
  type DbClientFactory,
  type DbClientLike,
  computeHmacSha256Hex,
  computeSha256Hex,
  verifyHmacSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';
import { resolveValidatedSigningSecret } from '../../middleware/prodAuthGuard.js';

export const F32_COLD_START_SLA_MS = 20;

export const F32_ALLOWED_CAPABILITIES = [
  'read:workouts',
  'read:nutrition',
  'write:webhooks',
  'ui:widget',
  'hook:post_workout',
] as const;

export type F32AllowedCapability = (typeof F32_ALLOWED_CAPABILITIES)[number];

const ALLOWED_CAPABILITY_SET = new Set<string>(F32_ALLOWED_CAPABILITIES);

export interface F32InstalledExtensionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  plugin_slug: string;
  capabilities_json: string[];
  manifest_hmac: string;
  cold_start_ms: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateInstalledExtensionInput {
  tenantId: string;
  idempotencyKey: string;
  pluginSlug: string;
  capabilities: string[];
  coldStartMs: number;
  incomingManifestHmac?: string;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateInstalledExtensionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: 'active' | 'sla_breach' | 'disabled';
  capabilities?: string[];
  coldStartMs?: number;
}

export class F32CapabilityDeniedError extends Error {
  public readonly deniedCapabilities: string[];

  constructor(deniedCapabilities: string[]) {
    super(
      `Unapproved sandbox capabilities denied: ${deniedCapabilities.join(', ')}`
    );
    this.name = 'F32CapabilityDeniedError';
    this.deniedCapabilities = deniedCapabilities;
  }
}

export class F32InvalidManifestHmacError extends Error {
  constructor() {
    super('Incoming manifest HMAC signature verification failed');
    this.name = 'F32InvalidManifestHmacError';
  }
}

export function assertCapabilitiesAllowed(capabilities: string[]): void {
  const denied = capabilities.filter((cap) => !ALLOWED_CAPABILITY_SET.has(cap));
  if (denied.length > 0) {
    throw new F32CapabilityDeniedError(denied);
  }
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F32PluginRuntimeRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateInstalledExtensionInput): Promise<{
    item: F32InstalledExtensionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    assertCapabilitiesAllowed(input.capabilities);

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_installed_extensions_f32
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F32InstalledExtensionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.cold_start_ms < F32_COLD_START_SLA_MS,
        };
      }

      const secret = input.signingSecret ?? resolveValidatedSigningSecret();
      const sortedCapabilities = [...input.capabilities].sort();
      const manifestPayload = `${input.tenantId}:${input.pluginSlug}:${sortedCapabilities.join(',')}`;

      if (
        input.incomingManifestHmac &&
        !verifyHmacSha256Hex(
          manifestPayload,
          secret,
          input.incomingManifestHmac
        )
      ) {
        throw new F32InvalidManifestHmacError();
      }

      const manifestHmac = computeHmacSha256Hex(manifestPayload, secret);
      const slaMet = input.coldStartMs < F32_COLD_START_SLA_MS;
      const status = slaMet ? 'active' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        pluginSlug: input.pluginSlug,
        capabilities: sortedCapabilities,
        manifestHmac,
        coldStartMs: input.coldStartMs,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_installed_extensions_f32 (
           tenant_id, idempotency_key, plugin_slug, capabilities_json,
           manifest_hmac, cold_start_ms, status, version, payload_json,
           audit_checksum
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 1, $8::jsonb, $9)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.pluginSlug,
          JSON.stringify(sortedCapabilities),
          manifestHmac,
          input.coldStartMs,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F32InstalledExtensionRow,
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
  ): Promise<F32InstalledExtensionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_installed_extensions_f32
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F32InstalledExtensionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F32InstalledExtensionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_installed_extensions_f32
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F32InstalledExtensionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateInstalledExtensionInput
  ): Promise<F32InstalledExtensionRow | null> {
    const sortedCapabilities = input.capabilities
      ? [...input.capabilities].sort()
      : null;
    if (sortedCapabilities) {
      assertCapabilitiesAllowed(sortedCapabilities);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        status: input.status ?? null,
        capabilities: sortedCapabilities,
        coldStartMs: input.coldStartMs ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_installed_extensions_f32
         SET status = COALESCE($4, status),
             capabilities_json = COALESCE($5::jsonb, capabilities_json),
             cold_start_ms = COALESCE($6, cold_start_ms),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.status ?? null,
          sortedCapabilities ? JSON.stringify(sortedCapabilities) : null,
          input.coldStartMs ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F32InstalledExtensionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_installed_extensions_f32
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
