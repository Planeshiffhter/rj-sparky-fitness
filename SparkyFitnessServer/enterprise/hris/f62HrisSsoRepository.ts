import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F62_ONBOARDING_SLA_MINUTES = 15;
export const F62_MAX_CONNECTOR_RETRIES = 5;

export interface F62HrisSsoProvisioningRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  hris_provider: 'workday' | 'okta' | 'bamboohr';
  protocol_mode: 'scim_2_0' | 'oidc';
  synced_member_count: number;
  onboarding_minutes: number;
  pii_minimized: boolean;
  connector_retry_count: number;
  sync_digest: string;
  webhook_hmac: string;
  status: 'synced' | 'sla_breach' | 'retrying' | 'deleted';
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateHrisSsoInput {
  tenantId: string;
  idempotencyKey: string;
  hrisProvider: 'workday' | 'okta' | 'bamboohr';
  protocolMode: 'scim_2_0' | 'oidc';
  syncedMemberCount: number;
  onboardingMinutes: number;
  piiMinimized: boolean;
  connectorRetryCount: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateHrisSsoInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  syncedMemberCount?: number;
  onboardingMinutes?: number;
  connectorRetryCount?: number;
  status?: 'synced' | 'sla_breach' | 'retrying';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F62HrisSsoRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateHrisSsoInput): Promise<{
    item: F62HrisSsoProvisioningRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    if (!input.signingSecret || input.signingSecret.trim().length === 0) {
      throw new Error('F62 HMAC signingSecret must be non-empty');
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hris_sso_provisioning_f62
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F62HrisSsoProvisioningRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.onboarding_minutes) < F62_ONBOARDING_SLA_MINUTES,
        };
      }

      const slaMet = input.onboardingMinutes < F62_ONBOARDING_SLA_MINUTES;
      const status: F62HrisSsoProvisioningRow['status'] = !slaMet
        ? 'sla_breach'
        : input.connectorRetryCount > 0
          ? 'retrying'
          : 'synced';

      const syncDigest = computeSha256Hex({
        tenantId: input.tenantId,
        hrisProvider: input.hrisProvider,
        protocolMode: input.protocolMode,
        syncedMemberCount: input.syncedMemberCount,
        onboardingMinutes: input.onboardingMinutes,
        piiMinimized: input.piiMinimized,
        connectorRetryCount: input.connectorRetryCount,
      });

      const webhookHmac = createHmac('sha256', input.signingSecret)
        .update(syncDigest)
        .digest('hex');

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        syncDigest,
        webhookHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_hris_sso_provisioning_f62 (
           tenant_id, idempotency_key, hris_provider, protocol_mode,
           synced_member_count, onboarding_minutes, pii_minimized,
           connector_retry_count, sync_digest, webhook_hmac, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.hrisProvider,
          input.protocolMode,
          input.syncedMemberCount,
          input.onboardingMinutes,
          input.piiMinimized,
          input.connectorRetryCount,
          syncDigest,
          webhookHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F62HrisSsoProvisioningRow,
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
  ): Promise<F62HrisSsoProvisioningRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hris_sso_provisioning_f62
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F62HrisSsoProvisioningRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F62HrisSsoProvisioningRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_hris_sso_provisioning_f62
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F62HrisSsoProvisioningRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateHrisSsoInput
  ): Promise<F62HrisSsoProvisioningRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        syncedMemberCount: input.syncedMemberCount ?? null,
        onboardingMinutes: input.onboardingMinutes ?? null,
        connectorRetryCount: input.connectorRetryCount ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hris_sso_provisioning_f62
         SET synced_member_count = COALESCE($4, synced_member_count),
             onboarding_minutes = COALESCE($5, onboarding_minutes),
             connector_retry_count = COALESCE($6, connector_retry_count),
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
          input.syncedMemberCount ?? null,
          input.onboardingMinutes ?? null,
          input.connectorRetryCount ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F62HrisSsoProvisioningRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_hris_sso_provisioning_f62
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
