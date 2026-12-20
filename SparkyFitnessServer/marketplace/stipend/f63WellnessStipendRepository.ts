import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F63_REDEMPTION_SLA_PCT = 70;
export const F63_GMV_TAKE_RATE = 0.05;

export type F63RewardChannel = 'gift_card' | 'hsa' | 'gear_stipend';
export type F63LedgerStatus = 'redeemed' | 'sla_breach' | 'flagged' | 'deleted';

export interface F63WellnessStipendLedgerRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  reward_channel: F63RewardChannel;
  points_redeemed: number;
  gmv_cents: number;
  platform_fee_cents: number;
  reward_redemption_pct: number;
  wearable_verified: boolean;
  fraud_check_passed: boolean;
  ledger_digest: string;
  webhook_hmac: string;
  status: F63LedgerStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWellnessStipendInput {
  tenantId: string;
  idempotencyKey: string;
  rewardChannel: F63RewardChannel;
  pointsRedeemed: number;
  gmvCents: number;
  rewardRedemptionPct: number;
  wearableVerified: boolean;
  fraudCheckPassed: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateWellnessStipendInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  rewardRedemptionPct?: number;
  status?: Exclude<F63LedgerStatus, 'deleted'>;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export function computeWebhookHmacHex(
  secret: string,
  payload: Record<string, unknown>
): string {
  return createHmac('sha256', secret)
    .update(JSON.stringify(payload))
    .digest('hex');
}

export class F63WellnessStipendRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateWellnessStipendInput): Promise<{
    item: F63WellnessStipendLedgerRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_stipend_ledger_f63
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F63WellnessStipendLedgerRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.reward_redemption_pct) >= F63_REDEMPTION_SLA_PCT,
        };
      }

      const platformFeeCents = Math.round(input.gmvCents * F63_GMV_TAKE_RATE);
      const slaMet = input.rewardRedemptionPct >= F63_REDEMPTION_SLA_PCT;
      const status: F63LedgerStatus = slaMet ? 'redeemed' : 'sla_breach';

      const ledgerDigest = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        rewardChannel: input.rewardChannel,
        pointsRedeemed: input.pointsRedeemed,
        gmvCents: input.gmvCents,
        platformFeeCents,
        wearableVerified: input.wearableVerified,
        fraudCheckPassed: input.fraudCheckPassed,
      });

      const webhookHmac = computeWebhookHmacHex(input.signingSecret, {
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        rewardChannel: input.rewardChannel,
        gmvCents: input.gmvCents,
        platformFeeCents,
        ledgerDigest,
      });

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        ledgerDigest,
        webhookHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_wellness_stipend_ledger_f63 (
           tenant_id, idempotency_key, reward_channel, points_redeemed,
           gmv_cents, platform_fee_cents, reward_redemption_pct,
           wearable_verified, fraud_check_passed, ledger_digest,
           webhook_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13::jsonb, $14)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.rewardChannel,
          input.pointsRedeemed,
          input.gmvCents,
          platformFeeCents,
          input.rewardRedemptionPct,
          input.wearableVerified,
          input.fraudCheckPassed,
          ledgerDigest,
          webhookHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F63WellnessStipendLedgerRow,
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
  ): Promise<F63WellnessStipendLedgerRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_stipend_ledger_f63
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F63WellnessStipendLedgerRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F63WellnessStipendLedgerRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_stipend_ledger_f63
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F63WellnessStipendLedgerRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateWellnessStipendInput
  ): Promise<F63WellnessStipendLedgerRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        rewardRedemptionPct: input.rewardRedemptionPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wellness_stipend_ledger_f63
         SET reward_redemption_pct = COALESCE($4, reward_redemption_pct),
             status = COALESCE($5, status),
             audit_checksum = $6,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.rewardRedemptionPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F63WellnessStipendLedgerRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wellness_stipend_ledger_f63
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
