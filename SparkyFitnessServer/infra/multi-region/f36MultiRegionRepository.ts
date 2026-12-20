import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F36_EDGE_TTFB_SLA_MS = 80;

export const F36_SUPPORTED_REGIONS = new Set([
  'us-east-1',
  'us-west-2',
  'eu-central-1',
  'eu-west-1',
  'ap-south-1',
  'ap-southeast-1',
  'ap-northeast-1',
]);

export function validateRegions(regions: string[]): string[] {
  return regions.filter((r) => !F36_SUPPORTED_REGIONS.has(r));
}

export interface F36RegionalShardRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  home_region: string;
  replica_regions_json: string[];
  geo_dns_target: string;
  edge_ttfb_ms: number;
  replication_lag_ms: number;
  routing_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateRegionalShardInput {
  tenantId: string;
  idempotencyKey: string;
  homeRegion: string;
  replicaRegions: string[];
  geoDnsTarget: string;
  edgeTtfbMs: number;
  replicationLagMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateRegionalShardInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  edgeTtfbMs?: number;
  replicationLagMs?: number;
  status?: 'active' | 'sla_breach' | 'failover';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F36MultiRegionRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateRegionalShardInput): Promise<{
    item: F36RegionalShardRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_shard_directory_f36
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F36RegionalShardRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.edge_ttfb_ms < F36_EDGE_TTFB_SLA_MS,
        };
      }

      const slaMet = input.edgeTtfbMs < F36_EDGE_TTFB_SLA_MS;
      const status = slaMet ? 'active' : 'sla_breach';
      const routingDigest = computeSha256Hex({
        tenantId: input.tenantId,
        homeRegion: input.homeRegion,
        replicaRegions: input.replicaRegions,
        geoDnsTarget: input.geoDnsTarget,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        homeRegion: input.homeRegion,
        routingDigest,
        edgeTtfbMs: input.edgeTtfbMs,
        replicationLagMs: input.replicationLagMs,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_regional_shard_directory_f36 (
           tenant_id, idempotency_key, home_region, replica_regions_json,
           geo_dns_target, edge_ttfb_ms, replication_lag_ms, routing_digest,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.homeRegion,
          JSON.stringify(input.replicaRegions),
          input.geoDnsTarget,
          input.edgeTtfbMs,
          input.replicationLagMs,
          routingDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F36RegionalShardRow,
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
  ): Promise<F36RegionalShardRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_shard_directory_f36
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F36RegionalShardRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F36RegionalShardRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_shard_directory_f36
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F36RegionalShardRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateRegionalShardInput
  ): Promise<F36RegionalShardRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        edgeTtfbMs: input.edgeTtfbMs ?? null,
        replicationLagMs: input.replicationLagMs ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_regional_shard_directory_f36
         SET edge_ttfb_ms = COALESCE($4, edge_ttfb_ms),
             replication_lag_ms = COALESCE($5, replication_lag_ms),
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
          input.edgeTtfbMs ?? null,
          input.replicationLagMs ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F36RegionalShardRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_regional_shard_directory_f36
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
