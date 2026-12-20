import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F29_TTFA_SLA_MS = 220;

export type F29AudioCodec = 'opus' | 'pcm16';
export type F29SessionStatus =
  'streaming' | 'completed' | 'sla_breach' | 'deleted';

export interface F29AudioMediaSessionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  locale_code: string;
  codec: F29AudioCodec;
  vad_confidence: number;
  ttfa_ms: number;
  audio_manifest_sha256: string;
  status: F29SessionStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAudioMediaSessionInput {
  tenantId: string;
  idempotencyKey: string;
  localeCode: string;
  codec: F29AudioCodec;
  vadConfidence: number;
  ttfaMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateAudioMediaSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  localeCode?: string;
  codec?: F29AudioCodec;
  vadConfidence?: number;
  ttfaMs?: number;
  status?: Exclude<F29SessionStatus, 'deleted'>;
}

export function isTtfaSlaMet(ttfaMs: number): boolean {
  return ttfaMs < F29_TTFA_SLA_MS;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F29VoiceMultimodalRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateAudioMediaSessionInput): Promise<{
    item: F29AudioMediaSessionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_audio_media_sessions_f29
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F29AudioMediaSessionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isTtfaSlaMet(row.ttfa_ms),
        };
      }

      const slaMet = isTtfaSlaMet(input.ttfaMs);
      const status: F29SessionStatus = slaMet ? 'streaming' : 'sla_breach';
      const audioManifestSha256 = computeSha256Hex({
        tenantId: input.tenantId,
        localeCode: input.localeCode,
        codec: input.codec,
        vadConfidence: input.vadConfidence,
        ttfaMs: input.ttfaMs,
        payloadJson: input.payloadJson,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        localeCode: input.localeCode,
        codec: input.codec,
        vadConfidence: input.vadConfidence,
        ttfaMs: input.ttfaMs,
        audioManifestSha256,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_audio_media_sessions_f29 (
           tenant_id, idempotency_key, locale_code, codec,
           vad_confidence, ttfa_ms, audio_manifest_sha256,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.localeCode,
          input.codec,
          input.vadConfidence,
          input.ttfaMs,
          audioManifestSha256,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F29AudioMediaSessionRow,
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
  ): Promise<F29AudioMediaSessionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_audio_media_sessions_f29
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F29AudioMediaSessionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F29AudioMediaSessionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_audio_media_sessions_f29
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F29AudioMediaSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateAudioMediaSessionInput
  ): Promise<F29AudioMediaSessionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        localeCode: input.localeCode ?? null,
        codec: input.codec ?? null,
        vadConfidence: input.vadConfidence ?? null,
        ttfaMs: input.ttfaMs ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_audio_media_sessions_f29
         SET locale_code = COALESCE($4, locale_code),
             codec = COALESCE($5, codec),
             vad_confidence = COALESCE($6, vad_confidence),
             ttfa_ms = COALESCE($7, ttfa_ms),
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
          input.localeCode ?? null,
          input.codec ?? null,
          input.vadConfidence ?? null,
          input.ttfaMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F29AudioMediaSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_audio_media_sessions_f29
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
