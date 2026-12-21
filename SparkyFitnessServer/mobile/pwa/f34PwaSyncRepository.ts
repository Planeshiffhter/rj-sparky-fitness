import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F34_LIGHTHOUSE_PWA_SLA_MIN = 95;

export type F34CursorStatus =
  'synced' | 'sla_breach' | 'offline_queued' | 'deleted';

export interface F34MobileSyncCursorRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  device_key: string;
  cursor_token: string;
  pending_mutations: number;
  lighthouse_pwa_score: number;
  push_endpoint_sha256: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateMobileSyncCursorInput {
  tenantId: string;
  idempotencyKey: string;
  deviceKey: string;
  cursorToken: string;
  pendingMutations: number;
  lighthousePwaScore: number;
  pushEndpoint: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateMobileSyncCursorInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  cursorToken?: string;
  pendingMutations?: number;
  lighthousePwaScore?: number;
  pushEndpoint?: string;
  status?: 'synced' | 'sla_breach' | 'offline_queued';
}

export function deriveCursorStatus(
  lighthousePwaScore: number,
  pendingMutations: number
): 'synced' | 'sla_breach' | 'offline_queued' {
  if (lighthousePwaScore < F34_LIGHTHOUSE_PWA_SLA_MIN) {
    return 'sla_breach';
  }
  if (pendingMutations > 0) {
    return 'offline_queued';
  }
  return 'synced';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F34PwaSyncRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateMobileSyncCursorInput): Promise<{
    item: F34MobileSyncCursorRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_mobile_sync_cursors_f34
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F34MobileSyncCursorRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.lighthouse_pwa_score >= F34_LIGHTHOUSE_PWA_SLA_MIN,
        };
      }

      const pushEndpointSha256 = computeSha256Hex(input.pushEndpoint.trim());
      const slaMet = input.lighthousePwaScore >= F34_LIGHTHOUSE_PWA_SLA_MIN;
      const status = deriveCursorStatus(
        input.lighthousePwaScore,
        input.pendingMutations
      );

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        deviceKey: input.deviceKey,
        cursorToken: input.cursorToken,
        pendingMutations: input.pendingMutations,
        lighthousePwaScore: input.lighthousePwaScore,
        pushEndpointSha256,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_mobile_sync_cursors_f34 (
           tenant_id, idempotency_key, device_key, cursor_token,
           pending_mutations, lighthouse_pwa_score, push_endpoint_sha256,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.deviceKey,
          input.cursorToken,
          input.pendingMutations,
          input.lighthousePwaScore,
          pushEndpointSha256,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F34MobileSyncCursorRow,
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
  ): Promise<F34MobileSyncCursorRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_mobile_sync_cursors_f34
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F34MobileSyncCursorRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F34MobileSyncCursorRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_mobile_sync_cursors_f34
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F34MobileSyncCursorRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateMobileSyncCursorInput
  ): Promise<F34MobileSyncCursorRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const pushEndpointSha256 = input.pushEndpoint
        ? computeSha256Hex(input.pushEndpoint.trim())
        : null;

      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        cursorToken: input.cursorToken ?? null,
        pendingMutations: input.pendingMutations ?? null,
        lighthousePwaScore: input.lighthousePwaScore ?? null,
        pushEndpointSha256,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_mobile_sync_cursors_f34
         SET cursor_token = COALESCE($4, cursor_token),
             pending_mutations = COALESCE($5, pending_mutations),
             lighthouse_pwa_score = COALESCE($6, lighthouse_pwa_score),
             push_endpoint_sha256 = COALESCE($7, push_endpoint_sha256),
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
          input.cursorToken ?? null,
          input.pendingMutations ?? null,
          input.lighthousePwaScore ?? null,
          pushEndpointSha256,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F34MobileSyncCursorRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_mobile_sync_cursors_f34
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
