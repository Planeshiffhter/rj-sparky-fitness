import { createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F37_NEGOTIATION_SLA_MS = 50;

export const F37_ALLOWED_CAPABILITIES = new Set<string>([
  'read_anonymized_metrics',
  'share_workout_templates',
  'exchange_nutrition_catalog',
  'federated_coach_roster',
  'webhook_event_bridge',
]);

export interface F37FederationLinkRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  partner_org_slug: string;
  capabilities_json: string[];
  negotiation_ms: number;
  handshake_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateFederationLinkInput {
  tenantId: string;
  idempotencyKey: string;
  partnerOrgSlug: string;
  capabilities: string[];
  negotiationMs: number;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateFederationLinkInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: 'linked' | 'sla_breach' | 'suspended';
  capabilities?: string[];
  negotiationMs?: number;
}

export class F37CapabilityDeniedError extends Error {
  public readonly deniedCapabilities: string[];

  constructor(deniedCapabilities: string[]) {
    super(
      `Disallowed federation capabilities denied: ${deniedCapabilities.join(', ')}`
    );
    this.name = 'F37CapabilityDeniedError';
    this.deniedCapabilities = deniedCapabilities;
  }
}

export function validateFederationCapabilities(
  capabilities: string[]
): string[] {
  return capabilities.filter((cap) => !F37_ALLOWED_CAPABILITIES.has(cap));
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F37FederationRepository {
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

  private computeHandshakeHmac(
    payload: string,
    overrideSecret?: string
  ): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateFederationLinkInput): Promise<{
    item: F37FederationLinkRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const denied = validateFederationCapabilities(input.capabilities);
    if (denied.length > 0) {
      throw new F37CapabilityDeniedError(denied);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ecosystem_federation_links_f37
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F37FederationLinkRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.negotiation_ms < F37_NEGOTIATION_SLA_MS,
        };
      }

      const sortedCapabilities = [...input.capabilities].sort();
      const handshakePayload = `${input.tenantId}:${input.partnerOrgSlug}:${sortedCapabilities.join(',')}`;
      const handshakeHmac = this.computeHandshakeHmac(
        handshakePayload,
        input.signingSecret
      );
      const slaMet = input.negotiationMs < F37_NEGOTIATION_SLA_MS;
      const status = slaMet ? 'linked' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        partnerOrgSlug: input.partnerOrgSlug,
        capabilities: sortedCapabilities,
        negotiationMs: input.negotiationMs,
        handshakeHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_ecosystem_federation_links_f37 (
           tenant_id, idempotency_key, partner_org_slug, capabilities_json,
           negotiation_ms, handshake_hmac, status, version, payload_json,
           audit_checksum
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 1, $8::jsonb, $9)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.partnerOrgSlug,
          JSON.stringify(sortedCapabilities),
          input.negotiationMs,
          handshakeHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F37FederationLinkRow,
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
  ): Promise<F37FederationLinkRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ecosystem_federation_links_f37
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F37FederationLinkRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F37FederationLinkRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_ecosystem_federation_links_f37
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F37FederationLinkRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateFederationLinkInput
  ): Promise<F37FederationLinkRow | null> {
    const sortedCapabilities = input.capabilities
      ? [...input.capabilities].sort()
      : null;
    if (sortedCapabilities) {
      const denied = validateFederationCapabilities(sortedCapabilities);
      if (denied.length > 0) {
        throw new F37CapabilityDeniedError(denied);
      }
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        status: input.status ?? null,
        capabilities: sortedCapabilities,
        negotiationMs: input.negotiationMs ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ecosystem_federation_links_f37
         SET status = COALESCE($4, status),
             capabilities_json = COALESCE($5::jsonb, capabilities_json),
             negotiation_ms = COALESCE($6, negotiation_ms),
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
          input.negotiationMs ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F37FederationLinkRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_ecosystem_federation_links_f37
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
