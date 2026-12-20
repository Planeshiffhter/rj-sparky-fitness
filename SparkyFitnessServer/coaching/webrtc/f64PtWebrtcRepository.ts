import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F64_COACH_ADOPTION_SLA_PCT = 40;
export const F64_AUDIO_FALLBACK_KBPS = 250;

export type F64MediaMode = 'video_hd' | 'audio_first_fallback';
export type F64SessionStatus =
  'active' | 'audio_fallback' | 'sla_breach' | 'ended' | 'deleted';

export interface F64PtWebrtcSessionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  room_code: string;
  media_mode: F64MediaMode;
  bandwidth_kbps: number;
  coach_adoption_pct: number;
  e2ee_consent_granted: boolean;
  r38_notes_enabled: boolean;
  session_digest: string;
  room_token_hmac: string;
  status: F64SessionStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePtWebrtcSessionInput {
  tenantId: string;
  idempotencyKey: string;
  roomCode: string;
  mediaMode: F64MediaMode;
  bandwidthKbps: number;
  coachAdoptionPct: number;
  e2eeConsentGranted: boolean;
  r38NotesEnabled: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdatePtWebrtcSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  mediaMode?: F64MediaMode;
  bandwidthKbps?: number;
  coachAdoptionPct?: number;
  r38NotesEnabled?: boolean;
  status?: 'active' | 'audio_fallback' | 'sla_breach' | 'ended';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F64PtWebrtcRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreatePtWebrtcSessionInput): Promise<{
    item: F64PtWebrtcSessionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_pt_webrtc_sessions_f64
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F64PtWebrtcSessionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.coach_adoption_pct) >= F64_COACH_ADOPTION_SLA_PCT,
        };
      }

      const slaMet = input.coachAdoptionPct >= F64_COACH_ADOPTION_SLA_PCT;
      const shouldFallback = input.bandwidthKbps < F64_AUDIO_FALLBACK_KBPS;
      const mediaMode: F64MediaMode = shouldFallback
        ? 'audio_first_fallback'
        : input.mediaMode;
      const status: F64SessionStatus = shouldFallback
        ? 'audio_fallback'
        : !slaMet
          ? 'sla_breach'
          : mediaMode === 'audio_first_fallback'
            ? 'audio_fallback'
            : 'active';

      const sessionDigest = computeSha256Hex({
        tenantId: input.tenantId,
        roomCode: input.roomCode,
        mediaMode,
        bandwidthKbps: input.bandwidthKbps,
        e2eeConsentGranted: input.e2eeConsentGranted,
        r38NotesEnabled: input.r38NotesEnabled,
      });
      const roomTokenHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${input.roomCode}:${sessionDigest}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        roomCode: input.roomCode,
        mediaMode,
        bandwidthKbps: input.bandwidthKbps,
        coachAdoptionPct: input.coachAdoptionPct,
        sessionDigest,
        roomTokenHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_pt_webrtc_sessions_f64 (
           tenant_id, idempotency_key, room_code, media_mode,
           bandwidth_kbps, coach_adoption_pct, e2ee_consent_granted,
           r38_notes_enabled, session_digest, room_token_hmac,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.roomCode,
          mediaMode,
          input.bandwidthKbps,
          input.coachAdoptionPct,
          input.e2eeConsentGranted,
          input.r38NotesEnabled,
          sessionDigest,
          roomTokenHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F64PtWebrtcSessionRow,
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
  ): Promise<F64PtWebrtcSessionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_pt_webrtc_sessions_f64
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F64PtWebrtcSessionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F64PtWebrtcSessionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_pt_webrtc_sessions_f64
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F64PtWebrtcSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdatePtWebrtcSessionInput
  ): Promise<F64PtWebrtcSessionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const shouldFallback =
        input.bandwidthKbps !== undefined &&
        input.bandwidthKbps < F64_AUDIO_FALLBACK_KBPS;
      const effectiveMediaMode = shouldFallback
        ? 'audio_first_fallback'
        : (input.mediaMode ?? null);
      const effectiveStatus = shouldFallback
        ? 'audio_fallback'
        : (input.status ?? null);

      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        mediaMode: effectiveMediaMode,
        bandwidthKbps: input.bandwidthKbps ?? null,
        coachAdoptionPct: input.coachAdoptionPct ?? null,
        r38NotesEnabled: input.r38NotesEnabled ?? null,
        status: effectiveStatus,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_pt_webrtc_sessions_f64
         SET media_mode = COALESCE($4, media_mode),
             bandwidth_kbps = COALESCE($5, bandwidth_kbps),
             coach_adoption_pct = COALESCE($6, coach_adoption_pct),
             r38_notes_enabled = COALESCE($7, r38_notes_enabled),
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
          effectiveMediaMode,
          input.bandwidthKbps ?? null,
          input.coachAdoptionPct ?? null,
          input.r38NotesEnabled ?? null,
          effectiveStatus,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F64PtWebrtcSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_pt_webrtc_sessions_f64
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
