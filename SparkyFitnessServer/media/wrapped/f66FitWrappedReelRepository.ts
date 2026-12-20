import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F66_SOCIAL_SHARE_SLA_PCT = 18;
export const F66_REQUIRED_ASPECT_RATIO = '9:16';

export interface F66FitWrappedReelRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  recap_month: string;
  aspect_ratio: string;
  social_share_rate_pct: number;
  opt_in_anonymized_share: boolean;
  spot_k8s_batched: boolean;
  r38_highlight_script_enabled: boolean;
  reel_digest: string;
  share_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateFitWrappedReelInput {
  tenantId: string;
  idempotencyKey: string;
  recapMonth: string;
  aspectRatio: '9:16';
  socialShareRatePct: number;
  optInAnonymizedShare: boolean;
  spotK8sBatched: boolean;
  r38HighlightScriptEnabled: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateFitWrappedReelInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  socialShareRatePct?: number;
  spotK8sBatched?: boolean;
  status?: 'rendered' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F66FitWrappedReelRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateFitWrappedReelInput): Promise<{
    item: F66FitWrappedReelRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fit_wrapped_reels_f66
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F66FitWrappedReelRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.social_share_rate_pct) >= F66_SOCIAL_SHARE_SLA_PCT,
        };
      }

      const slaMet = input.socialShareRatePct >= F66_SOCIAL_SHARE_SLA_PCT;
      const status = slaMet ? 'rendered' : 'sla_breach';
      const reelDigest = computeSha256Hex({
        tenantId: input.tenantId,
        recapMonth: input.recapMonth,
        aspectRatio: input.aspectRatio,
        spotK8sBatched: input.spotK8sBatched,
        r38HighlightScriptEnabled: input.r38HighlightScriptEnabled,
      });
      const shareHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${reelDigest}:${input.recapMonth}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        reelDigest,
        shareHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_fit_wrapped_reels_f66 (
           tenant_id, idempotency_key, recap_month, aspect_ratio,
           social_share_rate_pct, opt_in_anonymized_share, spot_k8s_batched,
           r38_highlight_script_enabled, reel_digest, share_hmac, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.recapMonth,
          input.aspectRatio,
          input.socialShareRatePct,
          input.optInAnonymizedShare,
          input.spotK8sBatched,
          input.r38HighlightScriptEnabled,
          reelDigest,
          shareHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F66FitWrappedReelRow,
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
  ): Promise<F66FitWrappedReelRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fit_wrapped_reels_f66
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F66FitWrappedReelRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F66FitWrappedReelRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_fit_wrapped_reels_f66
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F66FitWrappedReelRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateFitWrappedReelInput
  ): Promise<F66FitWrappedReelRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        socialShareRatePct: input.socialShareRatePct ?? null,
        spotK8sBatched: input.spotK8sBatched ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_fit_wrapped_reels_f66
         SET social_share_rate_pct = COALESCE($4, social_share_rate_pct),
             spot_k8s_batched = COALESCE($5, spot_k8s_batched),
             status = COALESCE($6, status),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.socialShareRatePct ?? null,
          input.spotK8sBatched ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F66FitWrappedReelRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_fit_wrapped_reels_f66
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
