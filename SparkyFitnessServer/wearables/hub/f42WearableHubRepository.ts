import { createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F42_SYNC_UPTIME_SLA_BPS = 9920;

export const F42_SUPPORTED_PROVIDERS = new Set<string>([
  'garmin',
  'oura',
  'whoop',
  'apple_health',
  'fitbit',
]);

export interface F42WearableHubSyncRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  provider: string;
  oauth_token_sha256: string;
  records_ingested: number;
  sync_uptime_bps: number;
  webhook_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWearableHubSyncInput {
  tenantId: string;
  idempotencyKey: string;
  provider: string;
  oauthToken: string;
  recordsIngested: number;
  syncUptimeBps: number;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateWearableHubSyncInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: 'synced' | 'sla_breach' | 'paused';
  recordsIngested?: number;
  syncUptimeBps?: number;
}

export class F42UnsupportedProviderError extends Error {
  public readonly provider: string;

  constructor(provider: string) {
    super(`Unsupported wearable provider: ${provider}`);
    this.name = 'F42UnsupportedProviderError';
    this.provider = provider;
  }
}

export function isSupportedWearableProvider(provider: string): boolean {
  return F42_SUPPORTED_PROVIDERS.has(provider.toLowerCase());
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F42WearableHubRepository {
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

  private computeWebhookHmac(payload: string, overrideSecret?: string): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateWearableHubSyncInput): Promise<{
    item: F42WearableHubSyncRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const normalizedProvider = input.provider.toLowerCase();
    if (!isSupportedWearableProvider(normalizedProvider)) {
      throw new F42UnsupportedProviderError(input.provider);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wearable_hub_syncs_f42
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F42WearableHubSyncRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.sync_uptime_bps >= F42_SYNC_UPTIME_SLA_BPS,
        };
      }

      // Hash raw OAuth token immediately; never persist the raw secret.
      const oauthTokenSha256 = computeSha256Hex(input.oauthToken);
      const webhookPayload = `${input.tenantId}:${normalizedProvider}:${oauthTokenSha256}:${input.recordsIngested}`;
      const webhookHmac = this.computeWebhookHmac(
        webhookPayload,
        input.signingSecret
      );
      const slaMet = input.syncUptimeBps >= F42_SYNC_UPTIME_SLA_BPS;
      const status = slaMet ? 'synced' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        provider: normalizedProvider,
        oauthTokenSha256,
        recordsIngested: input.recordsIngested,
        syncUptimeBps: input.syncUptimeBps,
        webhookHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_wearable_hub_syncs_f42 (
           tenant_id, idempotency_key, provider, oauth_token_sha256,
           records_ingested, sync_uptime_bps, webhook_hmac, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          normalizedProvider,
          oauthTokenSha256,
          input.recordsIngested,
          input.syncUptimeBps,
          webhookHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F42WearableHubSyncRow,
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
  ): Promise<F42WearableHubSyncRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wearable_hub_syncs_f42
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F42WearableHubSyncRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F42WearableHubSyncRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wearable_hub_syncs_f42
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F42WearableHubSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateWearableHubSyncInput
  ): Promise<F42WearableHubSyncRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        status: input.status ?? null,
        recordsIngested: input.recordsIngested ?? null,
        syncUptimeBps: input.syncUptimeBps ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wearable_hub_syncs_f42
         SET status = COALESCE($4, status),
             records_ingested = COALESCE($5, records_ingested),
             sync_uptime_bps = COALESCE($6, sync_uptime_bps),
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
          input.recordsIngested ?? null,
          input.syncUptimeBps ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F42WearableHubSyncRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wearable_hub_syncs_f42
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
