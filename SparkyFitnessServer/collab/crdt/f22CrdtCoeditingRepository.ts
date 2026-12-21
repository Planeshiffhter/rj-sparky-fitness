import {
  type DbClientFactory,
  type DbClientLike,
  computeHmacSha256Hex,
  computeSha256Hex,
  verifyHmacSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';
import { resolveValidatedSigningSecret } from '../../middleware/prodAuthGuard.js';

export type F22CrdtSnapshotStatus =
  'synced' | 'converging' | 'degraded' | 'deleted';

export const F22_MAX_PROPAGATION_P95_MS = 40;
export const F22_DEGRADED_PROPAGATION_P95_MS = 80;
export const F22_MAX_ACTIVE_EDITORS = 25;

export interface F22CrdtSnapshotRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  document_key: string;
  state_vector_json: Record<string, unknown>;
  delta_payload_b64: string;
  delta_hmac: string;
  active_editors_count: number;
  propagation_p95_ms: number;
  status: F22CrdtSnapshotStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateCrdtSnapshotInput {
  tenantId: string;
  idempotencyKey: string;
  documentKey: string;
  stateVectorJson: Record<string, unknown>;
  deltaPayloadB64: string;
  providedDeltaHmac?: string;
  activeEditorsCount: number;
  propagationP95Ms: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateCrdtSnapshotInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  stateVectorJson?: Record<string, unknown>;
  deltaPayloadB64?: string;
  providedDeltaHmac?: string;
  activeEditorsCount?: number;
  propagationP95Ms?: number;
  status?: Exclude<F22CrdtSnapshotStatus, 'deleted'>;
  payloadJson?: Record<string, unknown>;
}

export class F22InvalidDeltaHmacError extends Error {
  public readonly code = 'INVALID_DELTA_HMAC';

  public constructor(
    message = 'Provided CRDT delta HMAC signature is invalid'
  ) {
    super(message);
    this.name = 'F22InvalidDeltaHmacError';
  }
}

export function evaluateCrdtSla(
  activeEditorsCount: number,
  propagationP95Ms: number
): Exclude<F22CrdtSnapshotStatus, 'deleted'> {
  if (
    activeEditorsCount > F22_MAX_ACTIVE_EDITORS ||
    propagationP95Ms >= F22_DEGRADED_PROPAGATION_P95_MS
  ) {
    return 'degraded';
  }
  if (propagationP95Ms >= F22_MAX_PROPAGATION_P95_MS) {
    return 'converging';
  }
  return 'synced';
}

export function mergeStateVectors(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing };
  for (const [peerKey, incomingVal] of Object.entries(incoming)) {
    const existingVal = merged[peerKey];
    if (
      typeof incomingVal === 'number' &&
      Number.isFinite(incomingVal) &&
      typeof existingVal === 'number' &&
      Number.isFinite(existingVal)
    ) {
      merged[peerKey] = Math.max(existingVal, incomingVal);
    } else {
      merged[peerKey] = incomingVal;
    }
  }
  return merged;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F22CrdtCoeditingRepository {
  private readonly clientFactory: DbClientFactory;
  private readonly explicitSigningSecret?: string;

  public constructor(
    clientFactory: DbClientFactory = defaultClientFactory,
    signingSecret?: string
  ) {
    this.clientFactory = clientFactory;
    this.explicitSigningSecret = signingSecret;
  }

  private resolveSecret(): string {
    return resolveValidatedSigningSecret(this.explicitSigningSecret);
  }

  public computeDeltaHmac(deltaPayloadB64: string): string {
    return computeHmacSha256Hex(deltaPayloadB64, this.resolveSecret());
  }

  public verifyDeltaHmac(
    deltaPayloadB64: string,
    providedHmac: string
  ): boolean {
    return verifyHmacSha256Hex(
      deltaPayloadB64,
      providedHmac,
      this.resolveSecret()
    );
  }

  public async createOrReplay(input: CreateCrdtSnapshotInput): Promise<{
    item: F22CrdtSnapshotRow;
    idempotentReplay: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_collab_crdt_snapshots_f22
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F22CrdtSnapshotRow,
          idempotentReplay: true,
        };
      }

      if (input.providedDeltaHmac !== undefined) {
        const valid = this.verifyDeltaHmac(
          input.deltaPayloadB64,
          input.providedDeltaHmac
        );
        if (!valid) {
          throw new F22InvalidDeltaHmacError();
        }
      }

      const deltaHmac = this.computeDeltaHmac(input.deltaPayloadB64);
      const status = evaluateCrdtSla(
        input.activeEditorsCount,
        input.propagationP95Ms
      );
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        documentKey: input.documentKey,
        stateVectorJson: input.stateVectorJson,
        deltaHmac,
        activeEditorsCount: input.activeEditorsCount,
        propagationP95Ms: input.propagationP95Ms,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_collab_crdt_snapshots_f22 (
           tenant_id, idempotency_key, document_key, state_vector_json,
           delta_payload_b64, delta_hmac, active_editors_count,
           propagation_p95_ms, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.documentKey,
          JSON.stringify(input.stateVectorJson),
          input.deltaPayloadB64,
          deltaHmac,
          input.activeEditorsCount,
          input.propagationP95Ms,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F22CrdtSnapshotRow,
        idempotentReplay: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50,
    documentKey?: string
  ): Promise<F22CrdtSnapshotRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const trimmedDocKey = documentKey?.trim();
      const res = trimmedDocKey
        ? await client.query(
            `SELECT * FROM public.rj_sparky_fitness_collab_crdt_snapshots_f22
             WHERE tenant_id = $1 AND document_key = $2 AND deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT $3`,
            [tenantId, trimmedDocKey, safeLimit]
          )
        : await client.query(
            `SELECT * FROM public.rj_sparky_fitness_collab_crdt_snapshots_f22
             WHERE tenant_id = $1 AND deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT $2`,
            [tenantId, safeLimit]
          );
      return res.rows as unknown as F22CrdtSnapshotRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F22CrdtSnapshotRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_collab_crdt_snapshots_f22
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F22CrdtSnapshotRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCrdtSnapshotInput
  ): Promise<F22CrdtSnapshotRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existingRes = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_collab_crdt_snapshots_f22
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.id, input.tenantId]
      );
      if (existingRes.rows.length === 0) {
        return null;
      }

      const current = existingRes.rows[0] as unknown as F22CrdtSnapshotRow;
      if (current.version !== input.expectedVersion) {
        return null;
      }

      const nextDeltaPayload =
        input.deltaPayloadB64 ?? current.delta_payload_b64;

      if (input.providedDeltaHmac !== undefined) {
        const valid = this.verifyDeltaHmac(
          nextDeltaPayload,
          input.providedDeltaHmac
        );
        if (!valid) {
          throw new F22InvalidDeltaHmacError();
        }
      }

      const nextStateVector = input.stateVectorJson
        ? mergeStateVectors(current.state_vector_json, input.stateVectorJson)
        : current.state_vector_json;
      const nextDeltaHmac = this.computeDeltaHmac(nextDeltaPayload);
      const nextActiveEditors =
        input.activeEditorsCount ?? current.active_editors_count;
      const nextPropagationP95Ms =
        input.propagationP95Ms ?? current.propagation_p95_ms;
      const nextStatus =
        input.status ??
        evaluateCrdtSla(nextActiveEditors, nextPropagationP95Ms);
      const nextPayloadJson = input.payloadJson
        ? { ...current.payload_json, ...input.payloadJson }
        : current.payload_json;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        stateVectorJson: nextStateVector,
        deltaHmac: nextDeltaHmac,
        activeEditorsCount: nextActiveEditors,
        propagationP95Ms: nextPropagationP95Ms,
        status: nextStatus,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_collab_crdt_snapshots_f22
         SET state_vector_json = $4::jsonb,
             delta_payload_b64 = $5,
             delta_hmac = $6,
             active_editors_count = $7,
             propagation_p95_ms = $8,
             status = $9,
             payload_json = $10::jsonb,
             audit_checksum = $11,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          JSON.stringify(nextStateVector),
          nextDeltaPayload,
          nextDeltaHmac,
          nextActiveEditors,
          nextPropagationP95Ms,
          nextStatus,
          JSON.stringify(nextPayloadJson),
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F22CrdtSnapshotRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_collab_crdt_snapshots_f22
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
