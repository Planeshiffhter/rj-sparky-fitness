import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F49_ACTIVE_CLIENT_SLA_MIN = 25;

export type F49WeeklyCheckinCadence = 'daily' | 'weekly' | 'biweekly';
export type F49RosterStatus = 'active' | 'sla_breach' | 'paused' | 'deleted';

export interface F49TrainerCoachRosterRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  roster_name: string;
  active_client_count: number;
  client_consent_granted: boolean;
  invite_token_sha256: string;
  consent_acl_hmac: string;
  weekly_checkin_cadence: F49WeeklyCheckinCadence;
  status: F49RosterStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateTrainerCoachRosterInput {
  tenantId: string;
  idempotencyKey: string;
  rosterName: string;
  activeClientCount: number;
  clientConsentGranted: boolean;
  rawInviteToken: string;
  weeklyCheckinCadence: F49WeeklyCheckinCadence;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateTrainerCoachRosterInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  rosterName?: string;
  activeClientCount?: number;
  weeklyCheckinCadence?: F49WeeklyCheckinCadence;
  status?: 'active' | 'sla_breach' | 'paused';
  payloadJson?: Record<string, unknown>;
}

export class F49ClientConsentRequiredError extends Error {
  public readonly code = 'CLIENT_CONSENT_REQUIRED';

  constructor(
    message = 'R22 client consent must be granted before creating a trainer roster'
  ) {
    super(message);
    this.name = 'F49ClientConsentRequiredError';
  }
}

export function hashInviteTokenSha256(rawInviteToken: string): string {
  return createHash('sha256').update(rawInviteToken).digest('hex');
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class PgTrainerCoachRepository {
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

  private computeConsentAclHmac(
    payload: string,
    overrideSecret?: string
  ): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateTrainerCoachRosterInput): Promise<{
    item: F49TrainerCoachRosterRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    if (input.clientConsentGranted !== true) {
      throw new F49ClientConsentRequiredError();
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_trainer_coach_rosters_f49
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F49TrainerCoachRosterRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.active_client_count >= F49_ACTIVE_CLIENT_SLA_MIN,
        };
      }

      // Hash raw invite token immediately with SHA-256; never persist raw_invite_token.
      const inviteTokenSha256 = hashInviteTokenSha256(input.rawInviteToken);
      const consentAclPayload = `${input.tenantId}:${input.rosterName}:${inviteTokenSha256}:${String(input.clientConsentGranted)}:${input.weeklyCheckinCadence}`;
      const consentAclHmac = this.computeConsentAclHmac(
        consentAclPayload,
        input.signingSecret
      );
      const slaMet = input.activeClientCount >= F49_ACTIVE_CLIENT_SLA_MIN;
      const status: F49RosterStatus = slaMet ? 'active' : 'sla_breach';

      const sanitizedPayload: Record<string, unknown> = {
        ...input.payloadJson,
      };
      delete sanitizedPayload.raw_invite_token;

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        rosterName: input.rosterName,
        activeClientCount: input.activeClientCount,
        clientConsentGranted: input.clientConsentGranted,
        inviteTokenSha256,
        consentAclHmac,
        weeklyCheckinCadence: input.weeklyCheckinCadence,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_trainer_coach_rosters_f49 (
           tenant_id, idempotency_key, roster_name, active_client_count,
           client_consent_granted, invite_token_sha256, consent_acl_hmac,
           weekly_checkin_cadence, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.rosterName,
          input.activeClientCount,
          input.clientConsentGranted,
          inviteTokenSha256,
          consentAclHmac,
          input.weeklyCheckinCadence,
          status,
          JSON.stringify(sanitizedPayload),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F49TrainerCoachRosterRow,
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
  ): Promise<F49TrainerCoachRosterRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_trainer_coach_rosters_f49
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F49TrainerCoachRosterRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F49TrainerCoachRosterRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_trainer_coach_rosters_f49
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F49TrainerCoachRosterRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateTrainerCoachRosterInput
  ): Promise<F49TrainerCoachRosterRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const sanitizedPayload = input.payloadJson
        ? { ...input.payloadJson }
        : null;
      if (sanitizedPayload) {
        delete sanitizedPayload.raw_invite_token;
      }

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        rosterName: input.rosterName ?? null,
        activeClientCount: input.activeClientCount ?? null,
        weeklyCheckinCadence: input.weeklyCheckinCadence ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_trainer_coach_rosters_f49
         SET roster_name = COALESCE($4, roster_name),
             active_client_count = COALESCE($5, active_client_count),
             weekly_checkin_cadence = COALESCE($6, weekly_checkin_cadence),
             status = COALESCE($7, status),
             payload_json = COALESCE($8::jsonb, payload_json),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.rosterName ?? null,
          input.activeClientCount ?? null,
          input.weeklyCheckinCadence ?? null,
          input.status ?? null,
          sanitizedPayload ? JSON.stringify(sanitizedPayload) : null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F49TrainerCoachRosterRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_trainer_coach_rosters_f49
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
