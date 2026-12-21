import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F73_TAKE_RATE = 0.15;
export const F73_MIN_COACH_RATING = 4.0;
export const F73_GMV_SLA_USD = 2000000;

export interface F73CoachMarketplaceRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  program_title: string;
  r19_cert_verified: boolean;
  coach_rating_score: number;
  program_price_cents: number;
  platform_take_cents: number;
  annualized_gmv_usd: number;
  program_digest: string;
  payout_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCoachMarketplaceInput {
  tenantId: string;
  idempotencyKey: string;
  programTitle: string;
  r19CertVerified: boolean;
  coachRatingScore: number;
  programPriceCents: number;
  annualizedGmvUsd: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateCoachMarketplaceInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  coachRatingScore?: number;
  programPriceCents?: number;
  annualizedGmvUsd?: number;
  status?: 'published' | 'sla_breach' | 'suspended';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F73CoachMarketplaceRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateCoachMarketplaceInput): Promise<{
    item: F73CoachMarketplaceRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_coach_marketplace_f73
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F73CoachMarketplaceRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.annualized_gmv_usd) >= F73_GMV_SLA_USD,
        };
      }

      const platformTakeCents = Math.round(
        input.programPriceCents * F73_TAKE_RATE
      );
      const slaMet = input.annualizedGmvUsd >= F73_GMV_SLA_USD;
      const status = slaMet ? 'published' : 'sla_breach';
      const programDigest = computeSha256Hex({
        tenantId: input.tenantId,
        programTitle: input.programTitle,
        r19CertVerified: input.r19CertVerified,
        coachRatingScore: input.coachRatingScore,
        programPriceCents: input.programPriceCents,
        platformTakeCents,
      });
      const payoutHmac = createHmac('sha256', input.signingSecret)
        .update(
          `${input.tenantId}:${programDigest}:${input.programPriceCents}:${platformTakeCents}`
        )
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        programDigest,
        payoutHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_coach_marketplace_f73 (
           tenant_id, idempotency_key, program_title, r19_cert_verified,
           coach_rating_score, program_price_cents, platform_take_cents,
           annualized_gmv_usd, program_digest, payout_hmac, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.programTitle,
          input.r19CertVerified,
          input.coachRatingScore,
          input.programPriceCents,
          platformTakeCents,
          input.annualizedGmvUsd,
          programDigest,
          payoutHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F73CoachMarketplaceRow,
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
  ): Promise<F73CoachMarketplaceRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_coach_marketplace_f73
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F73CoachMarketplaceRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F73CoachMarketplaceRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_coach_marketplace_f73
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F73CoachMarketplaceRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCoachMarketplaceInput
  ): Promise<F73CoachMarketplaceRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const platformTakeCents =
        input.programPriceCents !== undefined
          ? Math.round(input.programPriceCents * F73_TAKE_RATE)
          : null;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        coachRatingScore: input.coachRatingScore ?? null,
        programPriceCents: input.programPriceCents ?? null,
        platformTakeCents,
        annualizedGmvUsd: input.annualizedGmvUsd ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_coach_marketplace_f73
         SET coach_rating_score = COALESCE($4, coach_rating_score),
             program_price_cents = COALESCE($5, program_price_cents),
             platform_take_cents = COALESCE($6, platform_take_cents),
             annualized_gmv_usd = COALESCE($7, annualized_gmv_usd),
             status = COALESCE($8, status),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.coachRatingScore ?? null,
          input.programPriceCents ?? null,
          platformTakeCents,
          input.annualizedGmvUsd ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F73CoachMarketplaceRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_coach_marketplace_f73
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
