import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F67_MACRO_ACCURACY_SLA_PCT = 92;

export type F67RegionCode = 'india' | 'apac' | 'latam' | 'mena';
export type F67DishStatus =
  'verified' | 'sla_breach' | 'pending_review' | 'deleted';

export interface F67RegionalCuisineRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  region_code: F67RegionCode;
  dish_name: string;
  macro_accuracy_pct: number;
  confidence_band_pct: number;
  community_verified: boolean;
  r42_ontology_linked: boolean;
  dish_graph_digest: string;
  status: F67DishStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateRegionalCuisineInput {
  tenantId: string;
  idempotencyKey: string;
  regionCode: F67RegionCode;
  dishName: string;
  macroAccuracyPct: number;
  confidenceBandPct: number;
  communityVerified: boolean;
  r42OntologyLinked: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateRegionalCuisineInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  macroAccuracyPct?: number;
  confidenceBandPct?: number;
  status?: 'verified' | 'sla_breach' | 'pending_review';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F67RegionalCuisineRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateRegionalCuisineInput): Promise<{
    item: F67RegionalCuisineRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_cuisine_graph_f67
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F67RegionalCuisineRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.macro_accuracy_pct) > F67_MACRO_ACCURACY_SLA_PCT,
        };
      }

      const slaMet = input.macroAccuracyPct > F67_MACRO_ACCURACY_SLA_PCT;
      const status: F67DishStatus = slaMet ? 'verified' : 'sla_breach';
      const dishGraphDigest = computeSha256Hex({
        tenantId: input.tenantId,
        regionCode: input.regionCode,
        dishName: input.dishName,
        macroAccuracyPct: input.macroAccuracyPct,
        confidenceBandPct: input.confidenceBandPct,
        communityVerified: input.communityVerified,
        r42OntologyLinked: input.r42OntologyLinked,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        dishGraphDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_regional_cuisine_graph_f67 (
           tenant_id, idempotency_key, region_code, dish_name,
           macro_accuracy_pct, confidence_band_pct, community_verified,
           r42_ontology_linked, dish_graph_digest, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.regionCode,
          input.dishName,
          input.macroAccuracyPct,
          input.confidenceBandPct,
          input.communityVerified,
          input.r42OntologyLinked,
          dishGraphDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F67RegionalCuisineRow,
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
  ): Promise<F67RegionalCuisineRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_cuisine_graph_f67
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F67RegionalCuisineRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F67RegionalCuisineRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_regional_cuisine_graph_f67
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F67RegionalCuisineRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateRegionalCuisineInput
  ): Promise<F67RegionalCuisineRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        macroAccuracyPct: input.macroAccuracyPct ?? null,
        confidenceBandPct: input.confidenceBandPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_regional_cuisine_graph_f67
         SET macro_accuracy_pct = COALESCE($4, macro_accuracy_pct),
             confidence_band_pct = COALESCE($5, confidence_band_pct),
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
          input.macroAccuracyPct ?? null,
          input.confidenceBandPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F67RegionalCuisineRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_regional_cuisine_graph_f67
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
