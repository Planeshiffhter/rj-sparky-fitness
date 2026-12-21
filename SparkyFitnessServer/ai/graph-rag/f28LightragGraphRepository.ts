import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
  isAcyclicDag,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const GRAPH_QUERY_P95_SLA_MS = 200;

export type F28GraphEntityStatus =
  'indexed' | 'sla_breach' | 'stale' | 'deleted';

export interface GraphEdge {
  from: string;
  to: string;
  relation: string;
}

export interface F28GraphSyncEntityRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  entity_key: string;
  entity_type: string;
  edges_json: GraphEdge[];
  graph_digest: string;
  query_p95_ms: number;
  status: F28GraphEntityStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateGraphEntityInput {
  tenantId: string;
  idempotencyKey: string;
  entityKey: string;
  entityType: string;
  edges: GraphEdge[];
  queryP95Ms: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateGraphEntityInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  entityType?: string;
  edges?: GraphEdge[];
  queryP95Ms?: number;
  status?: Exclude<F28GraphEntityStatus, 'deleted'>;
}

export function validateGraphAcyclic(
  entityKey: string,
  edges: GraphEdge[]
): boolean {
  const nodeSet = new Set<string>([entityKey]);
  for (const edge of edges) {
    nodeSet.add(edge.from);
    nodeSet.add(edge.to);
  }
  return isAcyclicDag(Array.from(nodeSet), edges);
}

export function isGraphQuerySlaMet(queryP95Ms: number): boolean {
  return queryP95Ms < GRAPH_QUERY_P95_SLA_MS;
}

export function computeGraphDigest(
  tenantId: string,
  entityKey: string,
  entityType: string,
  edges: GraphEdge[]
): string {
  return computeSha256Hex({
    tenantId,
    entityKey,
    entityType,
    edges,
  });
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F28LightragGraphRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateGraphEntityInput): Promise<{
    item: F28GraphSyncEntityRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_graph_sync_entities_f28
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F28GraphSyncEntityRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isGraphQuerySlaMet(row.query_p95_ms),
        };
      }

      const slaMet = isGraphQuerySlaMet(input.queryP95Ms);
      const status: F28GraphEntityStatus = slaMet ? 'indexed' : 'sla_breach';
      const graphDigest = computeGraphDigest(
        input.tenantId,
        input.entityKey,
        input.entityType,
        input.edges
      );
      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        entityKey: input.entityKey,
        entityType: input.entityType,
        graphDigest,
        queryP95Ms: input.queryP95Ms,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_graph_sync_entities_f28 (
           tenant_id, idempotency_key, entity_key, entity_type,
           edges_json, graph_digest, query_p95_ms, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.entityKey,
          input.entityType,
          JSON.stringify(input.edges),
          graphDigest,
          input.queryP95Ms,
          status,
          JSON.stringify(input.payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F28GraphSyncEntityRow,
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
  ): Promise<F28GraphSyncEntityRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_graph_sync_entities_f28
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F28GraphSyncEntityRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F28GraphSyncEntityRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_graph_sync_entities_f28
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F28GraphSyncEntityRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateGraphEntityInput
  ): Promise<F28GraphSyncEntityRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const nextStatus =
        input.status ??
        (input.queryP95Ms !== undefined
          ? isGraphQuerySlaMet(input.queryP95Ms)
            ? 'indexed'
            : 'sla_breach'
          : undefined);

      const graphDigest =
        input.edges !== undefined
          ? computeSha256Hex({
              tenantId: input.tenantId,
              id: input.id,
              entityType: input.entityType ?? null,
              edges: input.edges,
            })
          : null;

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        entityType: input.entityType ?? null,
        edges: input.edges ?? null,
        graphDigest,
        queryP95Ms: input.queryP95Ms ?? null,
        status: nextStatus ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_graph_sync_entities_f28
         SET entity_type = COALESCE($4, entity_type),
             edges_json = COALESCE($5::jsonb, edges_json),
             graph_digest = COALESCE($6, graph_digest),
             query_p95_ms = COALESCE($7, query_p95_ms),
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
          input.entityType ?? null,
          input.edges !== undefined ? JSON.stringify(input.edges) : null,
          graphDigest,
          input.queryP95Ms ?? null,
          nextStatus ?? null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F28GraphSyncEntityRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_graph_sync_entities_f28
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
