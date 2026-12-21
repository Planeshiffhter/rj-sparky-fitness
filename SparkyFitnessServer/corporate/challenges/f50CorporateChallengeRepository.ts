import { createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F50_MIN_K_ANONYMITY = 10;
export const F50_MAX_DAILY_STEPS_PER_USER = 50000;
export const F50_PARTICIPATION_RATE_SLA_PCT = 58;

export interface F50CorporateChallengeRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  challenge_name: string;
  participant_count: number;
  participation_rate_pct: number;
  max_daily_steps_per_user: number;
  anti_cheat_verified: boolean;
  leaderboard_digest: string;
  challenge_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCorporateChallengeInput {
  tenantId: string;
  idempotencyKey: string;
  challengeName: string;
  participantCount: number;
  participationRatePct: number;
  maxDailyStepsPerUser: number;
  antiCheatVerified: boolean;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateCorporateChallengeInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  challengeName?: string;
  participantCount?: number;
  participationRatePct?: number;
  maxDailyStepsPerUser?: number;
  antiCheatVerified?: boolean;
  status?: 'active' | 'sla_breach' | 'completed';
}

export class F50KAnonymityViolationError extends Error {
  public readonly participantCount: number;

  constructor(participantCount: number) {
    super(
      `K-anonymity violation: participant_count (${participantCount}) must be >= ${F50_MIN_K_ANONYMITY}`
    );
    this.name = 'F50KAnonymityViolationError';
    this.participantCount = participantCount;
  }
}

export class F50AntiCheatRejectedError extends Error {
  public readonly reason: string;

  constructor(reason: string) {
    super(`Anti-cheat verification rejected: ${reason}`);
    this.name = 'F50AntiCheatRejectedError';
    this.reason = reason;
  }
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class PgCorporateChallengeRepository {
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

  private computeChallengeHmac(
    payload: string,
    overrideSecret?: string
  ): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateCorporateChallengeInput): Promise<{
    item: F50CorporateChallengeRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    if (input.participantCount < F50_MIN_K_ANONYMITY) {
      throw new F50KAnonymityViolationError(input.participantCount);
    }
    if (!input.antiCheatVerified) {
      throw new F50AntiCheatRejectedError('anti_cheat_verified must be true');
    }
    if (input.maxDailyStepsPerUser > F50_MAX_DAILY_STEPS_PER_USER) {
      throw new F50AntiCheatRejectedError(
        `max_daily_steps_per_user (${input.maxDailyStepsPerUser}) exceeds ${F50_MAX_DAILY_STEPS_PER_USER}`
      );
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_corporate_challenges_f50
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F50CorporateChallengeRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.participation_rate_pct) > F50_PARTICIPATION_RATE_SLA_PCT,
        };
      }

      const leaderboardDigest = computeSha256Hex({
        tenantId: input.tenantId,
        challengeName: input.challengeName,
        participantCount: input.participantCount,
        participationRatePct: input.participationRatePct,
        maxDailyStepsPerUser: input.maxDailyStepsPerUser,
        antiCheatVerified: input.antiCheatVerified,
      });

      const challengeHmacPayload = `${input.tenantId}:${input.challengeName}:${leaderboardDigest}:${input.participantCount}`;
      const challengeHmac = this.computeChallengeHmac(
        challengeHmacPayload,
        input.signingSecret
      );

      const slaMet =
        input.participationRatePct > F50_PARTICIPATION_RATE_SLA_PCT;
      const status = slaMet ? 'active' : 'sla_breach';

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        challengeName: input.challengeName,
        participantCount: input.participantCount,
        participationRatePct: input.participationRatePct,
        maxDailyStepsPerUser: input.maxDailyStepsPerUser,
        antiCheatVerified: input.antiCheatVerified,
        leaderboardDigest,
        challengeHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_corporate_challenges_f50 (
           tenant_id, idempotency_key, challenge_name, participant_count,
           participation_rate_pct, max_daily_steps_per_user, anti_cheat_verified,
           leaderboard_digest, challenge_hmac, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.challengeName,
          input.participantCount,
          input.participationRatePct,
          input.maxDailyStepsPerUser,
          input.antiCheatVerified,
          leaderboardDigest,
          challengeHmac,
          status,
          JSON.stringify(input.payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F50CorporateChallengeRow,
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
  ): Promise<F50CorporateChallengeRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_corporate_challenges_f50
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F50CorporateChallengeRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F50CorporateChallengeRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_corporate_challenges_f50
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F50CorporateChallengeRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCorporateChallengeInput
  ): Promise<F50CorporateChallengeRow | null> {
    if (
      input.participantCount !== undefined &&
      input.participantCount < F50_MIN_K_ANONYMITY
    ) {
      throw new F50KAnonymityViolationError(input.participantCount);
    }
    if (input.antiCheatVerified === false) {
      throw new F50AntiCheatRejectedError('anti_cheat_verified must be true');
    }
    if (
      input.maxDailyStepsPerUser !== undefined &&
      input.maxDailyStepsPerUser > F50_MAX_DAILY_STEPS_PER_USER
    ) {
      throw new F50AntiCheatRejectedError(
        `max_daily_steps_per_user (${input.maxDailyStepsPerUser}) exceeds ${F50_MAX_DAILY_STEPS_PER_USER}`
      );
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        challengeName: input.challengeName ?? null,
        participantCount: input.participantCount ?? null,
        participationRatePct: input.participationRatePct ?? null,
        maxDailyStepsPerUser: input.maxDailyStepsPerUser ?? null,
        antiCheatVerified: input.antiCheatVerified ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_corporate_challenges_f50
         SET challenge_name = COALESCE($4, challenge_name),
             participant_count = COALESCE($5, participant_count),
             participation_rate_pct = COALESCE($6, participation_rate_pct),
             max_daily_steps_per_user = COALESCE($7, max_daily_steps_per_user),
             anti_cheat_verified = COALESCE($8, anti_cheat_verified),
             status = COALESCE($9, status),
             audit_checksum = $10,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.challengeName ?? null,
          input.participantCount ?? null,
          input.participationRatePct ?? null,
          input.maxDailyStepsPerUser ?? null,
          input.antiCheatVerified ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F50CorporateChallengeRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_corporate_challenges_f50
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
