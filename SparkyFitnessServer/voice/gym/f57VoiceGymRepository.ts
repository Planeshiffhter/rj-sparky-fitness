import { createHash } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F57_VOICE_LOG_SLA_MS = 700;

export interface F57VoiceGymSessionRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  locale_code: string;
  exercise_name: string;
  logged_reps: number;
  logged_weight_kg: number;
  voice_log_latency_ms: number;
  vad_noise_gate_enabled: boolean;
  ephemeral_audio_purged: boolean;
  audio_session_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateVoiceGymSessionInput {
  tenantId: string;
  idempotencyKey: string;
  localeCode: string;
  exerciseName: string;
  loggedReps: number;
  loggedWeightKg: number;
  voiceLogLatencyMs: number;
  vadNoiseGateEnabled: boolean;
  ephemeralAudioPurged: boolean;
  rawAudioB64?: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateVoiceGymSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  loggedReps?: number;
  loggedWeightKg?: number;
  voiceLogLatencyMs?: number;
  status?: 'logged' | 'sla_breach' | 'noise_filtered';
}

function sha256Hex(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function stripRawAudio(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const sanitized = { ...payload };
  delete sanitized.raw_audio_b64;
  return sanitized;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F57VoiceGymRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateVoiceGymSessionInput): Promise<{
    item: F57VoiceGymSessionRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_voice_gym_sessions_f57
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F57VoiceGymSessionRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.voice_log_latency_ms) < F57_VOICE_LOG_SLA_MS,
        };
      }

      const slaMet = input.voiceLogLatencyMs < F57_VOICE_LOG_SLA_MS;
      const status = slaMet ? 'logged' : 'sla_breach';
      const audioSessionDigest = createHash('sha256')
        .update(
          JSON.stringify({
            tenantId: input.tenantId,
            localeCode: input.localeCode,
            exerciseName: input.exerciseName,
            loggedReps: input.loggedReps,
            loggedWeightKg: input.loggedWeightKg,
            voiceLogLatencyMs: input.voiceLogLatencyMs,
            rawAudioHash: input.rawAudioB64
              ? createHash('sha256').update(input.rawAudioB64).digest('hex')
              : null,
          })
        )
        .digest('hex');

      const checksum = sha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        audioSessionDigest,
        voiceLogLatencyMs: input.voiceLogLatencyMs,
        status,
      });

      const safePayload = stripRawAudio(input.payloadJson);

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_voice_gym_sessions_f57 (
           tenant_id, idempotency_key, locale_code, exercise_name,
           logged_reps, logged_weight_kg, voice_log_latency_ms,
           vad_noise_gate_enabled, ephemeral_audio_purged,
           audio_session_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.localeCode,
          input.exerciseName,
          input.loggedReps,
          input.loggedWeightKg,
          input.voiceLogLatencyMs,
          input.vadNoiseGateEnabled,
          input.ephemeralAudioPurged,
          audioSessionDigest,
          status,
          JSON.stringify(safePayload),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F57VoiceGymSessionRow,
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
  ): Promise<F57VoiceGymSessionRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_voice_gym_sessions_f57
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F57VoiceGymSessionRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F57VoiceGymSessionRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_voice_gym_sessions_f57
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F57VoiceGymSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateVoiceGymSessionInput
  ): Promise<F57VoiceGymSessionRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = sha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        loggedReps: input.loggedReps ?? null,
        loggedWeightKg: input.loggedWeightKg ?? null,
        voiceLogLatencyMs: input.voiceLogLatencyMs ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_voice_gym_sessions_f57
         SET logged_reps = COALESCE($4, logged_reps),
             logged_weight_kg = COALESCE($5, logged_weight_kg),
             voice_log_latency_ms = COALESCE($6, voice_log_latency_ms),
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
          input.loggedReps ?? null,
          input.loggedWeightKg ?? null,
          input.voiceLogLatencyMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F57VoiceGymSessionRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_voice_gym_sessions_f57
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
