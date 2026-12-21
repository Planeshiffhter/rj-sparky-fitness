import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F59_ALLOWED_TONE_VARIANTS = [
  'empathetic_coach',
  'neutral_scientist',
  'celebratory_peer',
] as const;

export const F59_BINGE_REDUCTION_SLA_PCT = 30 as const;

export type F59ToneVariant = (typeof F59_ALLOWED_TONE_VARIANTS)[number];
export type F59HabitLoopStatus = 'active' | 'sla_breach' | 'paused' | 'deleted';

export interface F59CbtHabitLoopRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  habit_cue_label: string;
  tone_variant: F59ToneVariant;
  journal_e2ee_encrypted: boolean;
  weekend_binge_reduction_pct: number;
  habit_graph_digest: string;
  nudge_hmac: string;
  status: F59HabitLoopStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCbtHabitLoopInput {
  tenantId: string;
  idempotencyKey: string;
  habitCueLabel: string;
  toneVariant: string;
  journalE2eeEncrypted: boolean;
  plaintextJournal?: string;
  weekendBingeReductionPct: number;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateCbtHabitLoopInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  habitCueLabel?: string;
  toneVariant?: string;
  weekendBingeReductionPct?: number;
  status?: 'active' | 'sla_breach' | 'paused';
  payloadJson?: Record<string, unknown>;
}

export class F59JournalE2eeRequiredError extends Error {
  public readonly code = 'JOURNAL_E2EE_REQUIRED';

  constructor(
    message = 'Private CBT journal entries must be end-to-end encrypted; plaintext journal content is forbidden'
  ) {
    super(message);
    this.name = 'F59JournalE2eeRequiredError';
  }
}

export class F59ToneGuardrailBlockedError extends Error {
  public readonly code = 'TONE_GUARDRAIL_BLOCKED';

  constructor(
    message = 'Blocked tone_variant; must be one of empathetic_coach, neutral_scientist, celebratory_peer'
  ) {
    super(message);
    this.name = 'F59ToneGuardrailBlockedError';
  }
}

export function isAllowedF59ToneVariant(
  toneVariant: string
): toneVariant is F59ToneVariant {
  return (F59_ALLOWED_TONE_VARIANTS as readonly string[]).includes(toneVariant);
}

export function computeHabitGraphDigest(params: {
  tenantId: string;
  habitCueLabel: string;
  toneVariant: F59ToneVariant;
  weekendBingeReductionPct: number;
}): string {
  const canonicalGraph = {
    schema: 'coaching.cbt_habit_loop.v1',
    tenant_id: params.tenantId,
    cue: params.habitCueLabel,
    tone_variant: params.toneVariant,
    weekend_binge_reduction_pct: params.weekendBingeReductionPct,
  };
  return createHash('sha256')
    .update(JSON.stringify(canonicalGraph))
    .digest('hex');
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F59CbtHabitRepository {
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

  private computeNudgeHmac(payload: string, overrideSecret?: string): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateCbtHabitLoopInput): Promise<{
    item: F59CbtHabitLoopRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const hasPlaintextJournal =
      typeof input.plaintextJournal === 'string' &&
      input.plaintextJournal.trim().length > 0;
    if (input.journalE2eeEncrypted !== true || hasPlaintextJournal) {
      throw new F59JournalE2eeRequiredError();
    }
    if (
      input.toneVariant === 'preachy' ||
      !isAllowedF59ToneVariant(input.toneVariant)
    ) {
      throw new F59ToneGuardrailBlockedError();
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cbt_habit_loops_f59
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F59CbtHabitLoopRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.weekend_binge_reduction_pct) >=
            F59_BINGE_REDUCTION_SLA_PCT,
        };
      }

      const habitGraphDigest = computeHabitGraphDigest({
        tenantId: input.tenantId,
        habitCueLabel: input.habitCueLabel,
        toneVariant: input.toneVariant,
        weekendBingeReductionPct: input.weekendBingeReductionPct,
      });

      const nudgeHmacPayload = `${input.tenantId}:${input.habitCueLabel}:${input.toneVariant}:${String(input.journalE2eeEncrypted)}:${habitGraphDigest}`;
      const nudgeHmac = this.computeNudgeHmac(
        nudgeHmacPayload,
        input.signingSecret
      );
      const slaMet =
        input.weekendBingeReductionPct >= F59_BINGE_REDUCTION_SLA_PCT;
      const status: F59HabitLoopStatus = slaMet ? 'active' : 'sla_breach';

      const sanitizedPayload: Record<string, unknown> = {
        ...input.payloadJson,
      };
      delete sanitizedPayload.plaintext_journal;

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        habitCueLabel: input.habitCueLabel,
        toneVariant: input.toneVariant,
        journalE2eeEncrypted: input.journalE2eeEncrypted,
        weekendBingeReductionPct: input.weekendBingeReductionPct,
        habitGraphDigest,
        nudgeHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_cbt_habit_loops_f59 (
           tenant_id, idempotency_key, habit_cue_label, tone_variant,
           journal_e2ee_encrypted, weekend_binge_reduction_pct, habit_graph_digest,
           nudge_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.habitCueLabel,
          input.toneVariant,
          input.journalE2eeEncrypted,
          input.weekendBingeReductionPct,
          habitGraphDigest,
          nudgeHmac,
          status,
          JSON.stringify(sanitizedPayload),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F59CbtHabitLoopRow,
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
  ): Promise<F59CbtHabitLoopRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cbt_habit_loops_f59
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F59CbtHabitLoopRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F59CbtHabitLoopRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_cbt_habit_loops_f59
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F59CbtHabitLoopRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCbtHabitLoopInput
  ): Promise<F59CbtHabitLoopRow | null> {
    if (
      input.toneVariant !== undefined &&
      (input.toneVariant === 'preachy' ||
        !isAllowedF59ToneVariant(input.toneVariant))
    ) {
      throw new F59ToneGuardrailBlockedError();
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const sanitizedPayload = input.payloadJson
        ? (() => {
            const copy = { ...input.payloadJson };
            delete copy.plaintext_journal;
            return copy;
          })()
        : null;

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        habitCueLabel: input.habitCueLabel ?? null,
        toneVariant: input.toneVariant ?? null,
        weekendBingeReductionPct: input.weekendBingeReductionPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cbt_habit_loops_f59
         SET habit_cue_label = COALESCE($4, habit_cue_label),
             tone_variant = COALESCE($5, tone_variant),
             weekend_binge_reduction_pct = COALESCE($6, weekend_binge_reduction_pct),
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
          input.habitCueLabel ?? null,
          input.toneVariant ?? null,
          input.weekendBingeReductionPct ?? null,
          input.status ?? null,
          sanitizedPayload ? JSON.stringify(sanitizedPayload) : null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F59CbtHabitLoopRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_cbt_habit_loops_f59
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
