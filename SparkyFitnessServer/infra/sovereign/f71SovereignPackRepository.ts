import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F71_DOCKER_PULLS_SLA = 50_000;

export interface F71SovereignPackRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  deployment_mode: string;
  ollama_local_enabled: boolean;
  air_gapped_verified: boolean;
  docker_pull_count: number;
  paid_ent_sla_tier: boolean;
  pack_digest: string;
  bundle_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateSovereignPackInput {
  tenantId: string;
  idempotencyKey: string;
  deploymentMode: 'docker_single' | 'helm_vpc' | 'air_gapped_bundle';
  ollamaLocalEnabled: boolean;
  airGappedVerified: boolean;
  dockerPullCount: number;
  paidEntSlaTier: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateSovereignPackInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  dockerPullCount?: number;
  paidEntSlaTier?: boolean;
  status?: 'packaged' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F71SovereignPackRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateSovereignPackInput): Promise<{
    item: F71SovereignPackRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_sovereign_packs_f71
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F71SovereignPackRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.docker_pull_count) >= F71_DOCKER_PULLS_SLA,
        };
      }

      const slaMet = input.dockerPullCount >= F71_DOCKER_PULLS_SLA;
      const status = slaMet ? 'packaged' : 'sla_breach';
      const packDigest = computeSha256Hex({
        tenantId: input.tenantId,
        deploymentMode: input.deploymentMode,
        ollamaLocalEnabled: input.ollamaLocalEnabled,
        airGappedVerified: input.airGappedVerified,
      });
      const bundleHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${packDigest}:${input.deploymentMode}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        packDigest,
        bundleHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_sovereign_packs_f71 (
           tenant_id, idempotency_key, deployment_mode, ollama_local_enabled,
           air_gapped_verified, docker_pull_count, paid_ent_sla_tier,
           pack_digest, bundle_hmac, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.deploymentMode,
          input.ollamaLocalEnabled,
          input.airGappedVerified,
          input.dockerPullCount,
          input.paidEntSlaTier,
          packDigest,
          bundleHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F71SovereignPackRow,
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
  ): Promise<F71SovereignPackRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_sovereign_packs_f71
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F71SovereignPackRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F71SovereignPackRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_sovereign_packs_f71
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F71SovereignPackRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateSovereignPackInput
  ): Promise<F71SovereignPackRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        dockerPullCount: input.dockerPullCount ?? null,
        paidEntSlaTier: input.paidEntSlaTier ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_sovereign_packs_f71
         SET docker_pull_count = COALESCE($4, docker_pull_count),
             paid_ent_sla_tier = COALESCE($5, paid_ent_sla_tier),
             status = COALESCE($6, status),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.dockerPullCount ?? null,
          input.paidEntSlaTier ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F71SovereignPackRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_sovereign_packs_f71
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
