import {
  type DbClientFactory,
  type DbClientLike,
  computeHmacSha256Hex,
  computeSha256Hex,
  verifyHmacSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';
import { resolveValidatedSigningSecret } from '../../middleware/prodAuthGuard.js';

export const F26_ENQUEUE_SLA_MS = 120;

export interface F26CommsDeliveryRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  direction: string;
  recipient_hash: string;
  mta_sts_policy: string;
  dkim_signature_hmac: string;
  enqueue_latency_ms: number;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateEmailDeliveryInput {
  tenantId: string;
  idempotencyKey: string;
  direction: 'outbound' | 'inbound';
  recipientAddress: string;
  mtaStsPolicy: 'enforce' | 'testing' | 'none';
  enqueueLatencyMs: number;
  incomingDkimHmac?: string;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateEmailDeliveryInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: 'enqueued' | 'delivered' | 'bounced' | 'sla_breach';
  mtaStsPolicy?: 'enforce' | 'testing' | 'none';
}

export class F26InvalidDkimSignatureError extends Error {
  constructor() {
    super('Incoming DKIM HMAC signature verification failed');
    this.name = 'F26InvalidDkimSignatureError';
  }
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F26EmailEdgeRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateEmailDeliveryInput): Promise<{
    item: F26CommsDeliveryRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_comms_delivery_log_f26
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F26CommsDeliveryRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.enqueue_latency_ms < F26_ENQUEUE_SLA_MS,
        };
      }

      const secret = input.signingSecret ?? resolveValidatedSigningSecret();
      const recipientHash = computeSha256Hex(
        input.recipientAddress.trim().toLowerCase()
      );
      const dkimPayload = `${input.tenantId}:${input.direction}:${recipientHash}:${input.mtaStsPolicy}`;
      if (
        input.incomingDkimHmac &&
        !verifyHmacSha256Hex(dkimPayload, secret, input.incomingDkimHmac)
      ) {
        throw new F26InvalidDkimSignatureError();
      }
      const dkimSignatureHmac = computeHmacSha256Hex(dkimPayload, secret);
      const slaMet = input.enqueueLatencyMs < F26_ENQUEUE_SLA_MS;
      const status = slaMet ? 'enqueued' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        direction: input.direction,
        recipientHash,
        mtaStsPolicy: input.mtaStsPolicy,
        dkimSignatureHmac,
        enqueueLatencyMs: input.enqueueLatencyMs,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_comms_delivery_log_f26 (
           tenant_id, idempotency_key, direction, recipient_hash,
           mta_sts_policy, dkim_signature_hmac, enqueue_latency_ms,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.direction,
          recipientHash,
          input.mtaStsPolicy,
          dkimSignatureHmac,
          input.enqueueLatencyMs,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F26CommsDeliveryRow,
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
  ): Promise<F26CommsDeliveryRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_comms_delivery_log_f26
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F26CommsDeliveryRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F26CommsDeliveryRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_comms_delivery_log_f26
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F26CommsDeliveryRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateEmailDeliveryInput
  ): Promise<F26CommsDeliveryRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        status: input.status ?? null,
        mtaStsPolicy: input.mtaStsPolicy ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_comms_delivery_log_f26
         SET status = COALESCE($4, status),
             mta_sts_policy = COALESCE($5, mta_sts_policy),
             audit_checksum = $6,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.status ?? null,
          input.mtaStsPolicy ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F26CommsDeliveryRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_comms_delivery_log_f26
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
