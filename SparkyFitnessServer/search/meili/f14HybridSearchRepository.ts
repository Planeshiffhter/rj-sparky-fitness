import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type CheckpointStatus =
  'pending' | 'syncing' | 'synced' | 'degraded' | 'failed';

export const VALID_CHECKPOINT_STATUSES: ReadonlySet<CheckpointStatus> =
  new Set<CheckpointStatus>([
    'pending',
    'syncing',
    'synced',
    'degraded',
    'failed',
  ]);

export interface HybridSearchCheckpointRecord {
  id: string;
  tenantId: string;
  indexName: string;
  collectionNamespace: string;
  status: CheckpointStatus;
  bm25Weight: number;
  vectorWeight: number;
  lastSyncedCursor: string;
  documentsIndexed: number;
  vectorDimensions: number;
  idempotencyKey: string;
  payloadHash: string;
  metadata: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CreateCheckpointInput {
  tenantId: string;
  indexName: string;
  collectionNamespace?: string;
  status?: CheckpointStatus;
  bm25Weight?: number;
  vectorWeight?: number;
  lastSyncedCursor?: string;
  documentsIndexed?: number;
  vectorDimensions?: number;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateCheckpointResult {
  record: HybridSearchCheckpointRecord;
  replayed: boolean;
  conflict: boolean;
}

export interface UpdateCheckpointInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  status?: CheckpointStatus;
  bm25Weight?: number;
  vectorWeight?: number;
  lastSyncedCursor?: string;
  documentsIndexed?: number;
  vectorDimensions?: number;
  metadata?: Record<string, unknown>;
}

export interface RankedDocumentHit {
  docId: string;
  rank: number;
  score?: number;
  metadata?: Record<string, unknown>;
}

export interface FusedHybridResult {
  docId: string;
  rrfScore: number;
  bm25Rank: number | null;
  vectorRank: number | null;
  bm25Contribution: number;
  vectorContribution: number;
  metadata: Record<string, unknown>;
}

const DEFAULT_RRF_K = 60;

/**
 * Deterministic weighted Reciprocal Rank Fusion (RRF) across BM25 lexical
 * rankings and dense vector rankings.
 */
export function fuseHybridRrf(
  bm25Ranks: readonly RankedDocumentHit[],
  vectorRanks: readonly RankedDocumentHit[],
  bm25Weight: number,
  vectorWeight: number,
  rrfK: number = DEFAULT_RRF_K
): FusedHybridResult[] {
  if (!Number.isFinite(bm25Weight) || bm25Weight < 0) {
    throw new Error('bm25Weight must be a finite non-negative number.');
  }
  if (!Number.isFinite(vectorWeight) || vectorWeight < 0) {
    throw new Error('vectorWeight must be a finite non-negative number.');
  }
  if (bm25Weight + vectorWeight <= 0) {
    throw new Error(
      'Sum of bm25Weight and vectorWeight must be greater than zero.'
    );
  }
  if (!Number.isFinite(rrfK) || rrfK <= 0) {
    throw new Error('rrfK must be a finite positive number.');
  }

  const bm25Best = new Map<string, RankedDocumentHit>();
  for (const hit of bm25Ranks) {
    if (
      typeof hit.docId !== 'string' ||
      hit.docId.trim().length === 0 ||
      !Number.isInteger(hit.rank) ||
      hit.rank < 1
    ) {
      throw new Error(
        'Invalid BM25 ranked hit: docId and positive integer rank required.'
      );
    }
    const existing = bm25Best.get(hit.docId);
    if (!existing || hit.rank < existing.rank) {
      bm25Best.set(hit.docId, hit);
    }
  }

  const vectorBest = new Map<string, RankedDocumentHit>();
  for (const hit of vectorRanks) {
    if (
      typeof hit.docId !== 'string' ||
      hit.docId.trim().length === 0 ||
      !Number.isInteger(hit.rank) ||
      hit.rank < 1
    ) {
      throw new Error(
        'Invalid vector ranked hit: docId and positive integer rank required.'
      );
    }
    const existing = vectorBest.get(hit.docId);
    if (!existing || hit.rank < existing.rank) {
      vectorBest.set(hit.docId, hit);
    }
  }

  const allDocIds = new Set<string>([...bm25Best.keys(), ...vectorBest.keys()]);
  const fused: FusedHybridResult[] = [];

  for (const docId of allDocIds) {
    const bm25Hit = bm25Best.get(docId);
    const vectorHit = vectorBest.get(docId);

    const bm25Rank = bm25Hit ? bm25Hit.rank : null;
    const vectorRank = vectorHit ? vectorHit.rank : null;

    const bm25Contribution =
      bm25Rank !== null && bm25Weight > 0
        ? Number((bm25Weight / (rrfK + bm25Rank)).toFixed(10))
        : 0;
    const vectorContribution =
      vectorRank !== null && vectorWeight > 0
        ? Number((vectorWeight / (rrfK + vectorRank)).toFixed(10))
        : 0;
    const rrfScore = Number(
      (bm25Contribution + vectorContribution).toFixed(10)
    );

    const mergedMetadata: Record<string, unknown> = {
      ...(bm25Hit?.metadata ?? {}),
      ...(vectorHit?.metadata ?? {}),
    };

    fused.push({
      docId,
      rrfScore,
      bm25Rank,
      vectorRank,
      bm25Contribution,
      vectorContribution,
      metadata: mergedMetadata,
    });
  }

  fused.sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) {
      return b.rrfScore - a.rrfScore;
    }
    const bestRankA = Math.min(
      a.bm25Rank ?? Number.POSITIVE_INFINITY,
      a.vectorRank ?? Number.POSITIVE_INFINITY
    );
    const bestRankB = Math.min(
      b.bm25Rank ?? Number.POSITIVE_INFINITY,
      b.vectorRank ?? Number.POSITIVE_INFINITY
    );
    if (bestRankA !== bestRankB) {
      return bestRankA - bestRankB;
    }
    return a.docId.localeCompare(b.docId);
  });

  return fused;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date(0).toISOString();
}

function asNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return asIsoString(value);
}

function asPlainObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function mapRowToCheckpoint(
  row: Record<string, unknown>
): HybridSearchCheckpointRecord {
  const rawStatus =
    typeof row.status === 'string'
      ? (row.status as CheckpointStatus)
      : 'pending';
  const status: CheckpointStatus = VALID_CHECKPOINT_STATUSES.has(rawStatus)
    ? rawStatus
    : 'pending';

  return {
    id: String(row.id ?? ''),
    tenantId: String(row.tenant_id ?? ''),
    indexName: String(row.index_name ?? ''),
    collectionNamespace: String(row.collection_namespace ?? 'default'),
    status,
    bm25Weight: Number(row.bm25_weight ?? 0.5),
    vectorWeight: Number(row.vector_weight ?? 0.5),
    lastSyncedCursor: String(row.last_synced_cursor ?? ''),
    documentsIndexed: Number(row.documents_indexed ?? 0),
    vectorDimensions: Number(row.vector_dimensions ?? 768),
    idempotencyKey: String(row.idempotency_key ?? ''),
    payloadHash: String(row.payload_hash ?? ''),
    metadata: asPlainObject(row.metadata),
    version: Number(row.version ?? 1),
    createdAt: asIsoString(row.created_at),
    updatedAt: asIsoString(row.updated_at),
    deletedAt: asNullableIsoString(row.deleted_at),
  };
}

const SELECT_COLUMNS = `
  id,
  tenant_id,
  index_name,
  collection_namespace,
  status,
  bm25_weight,
  vector_weight,
  last_synced_cursor,
  documents_indexed,
  vector_dimensions,
  idempotency_key,
  payload_hash,
  metadata,
  version,
  created_at,
  updated_at,
  deleted_at
`;

export class F14HybridSearchRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  private async withClient<T>(
    tenantId: string,
    fn: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await fn(client);
    } finally {
      client.release?.();
    }
  }

  public async createOrReplayCheckpoint(
    input: CreateCheckpointInput
  ): Promise<CreateCheckpointResult> {
    const collectionNamespace = input.collectionNamespace ?? 'default';
    const status: CheckpointStatus = input.status ?? 'pending';
    const bm25Weight = input.bm25Weight ?? 0.5;
    const vectorWeight = input.vectorWeight ?? 0.5;
    const lastSyncedCursor = input.lastSyncedCursor ?? '';
    const documentsIndexed = input.documentsIndexed ?? 0;
    const vectorDimensions = input.vectorDimensions ?? 768;
    const metadata = input.metadata ?? {};
    const idempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : randomUUID();

    const payloadHash = computeSha256Hex({
      indexName: input.indexName,
      collectionNamespace,
      status,
      bm25Weight,
      vectorWeight,
      lastSyncedCursor,
      documentsIndexed,
      vectorDimensions,
      metadata,
    });

    return this.withClient(input.tenantId, async (client) => {
      const existingRes = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f14_search_sync_checkpoints
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.tenantId, idempotencyKey]
      );

      const existingRow = existingRes.rows[0];
      if (existingRow) {
        const existingRecord = mapRowToCheckpoint(existingRow);
        if (existingRecord.payloadHash !== payloadHash) {
          return {
            record: existingRecord,
            replayed: false,
            conflict: true,
          };
        }
        return {
          record: existingRecord,
          replayed: true,
          conflict: false,
        };
      }

      const id = randomUUID();
      const insertRes = await client.query(
        `
        INSERT INTO public.r14_f14_search_sync_checkpoints (
          id,
          tenant_id,
          index_name,
          collection_namespace,
          status,
          bm25_weight,
          vector_weight,
          last_synced_cursor,
          documents_indexed,
          vector_dimensions,
          idempotency_key,
          payload_hash,
          metadata,
          version,
          created_at,
          updated_at,
          deleted_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, 1, NOW(), NOW(), NULL
        )
        RETURNING ${SELECT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.indexName,
          collectionNamespace,
          status,
          bm25Weight,
          vectorWeight,
          lastSyncedCursor,
          documentsIndexed,
          vectorDimensions,
          idempotencyKey,
          payloadHash,
          JSON.stringify(metadata),
        ]
      );

      const createdRow = insertRes.rows[0];
      if (!createdRow) {
        throw new Error('Failed to insert search sync checkpoint record.');
      }

      return {
        record: mapRowToCheckpoint(createdRow),
        replayed: false,
        conflict: false,
      };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<HybridSearchCheckpointRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f14_search_sync_checkpoints
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC, id ASC
        LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return res.rows.map(mapRowToCheckpoint);
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<HybridSearchCheckpointRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f14_search_sync_checkpoints
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [tenantId, id]
      );
      const row = res.rows[0];
      return row ? mapRowToCheckpoint(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateCheckpointInput
  ): Promise<HybridSearchCheckpointRecord | null> {
    return this.withClient(input.tenantId, async (client) => {
      const res = await client.query(
        `
        UPDATE public.r14_f14_search_sync_checkpoints
        SET
          status = COALESCE($4, status),
          bm25_weight = COALESCE($5, bm25_weight),
          vector_weight = COALESCE($6, vector_weight),
          last_synced_cursor = COALESCE($7, last_synced_cursor),
          documents_indexed = COALESCE($8, documents_indexed),
          vector_dimensions = COALESCE($9, vector_dimensions),
          metadata = COALESCE($10::jsonb, metadata),
          version = version + 1,
          updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
        `,
        [
          input.tenantId,
          input.id,
          input.expectedVersion,
          input.status ?? null,
          input.bm25Weight ?? null,
          input.vectorWeight ?? null,
          input.lastSyncedCursor ?? null,
          input.documentsIndexed ?? null,
          input.vectorDimensions ?? null,
          input.metadata !== undefined ? JSON.stringify(input.metadata) : null,
        ]
      );
      const row = res.rows[0];
      return row ? mapRowToCheckpoint(row) : null;
    });
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `
        UPDATE public.r14_f14_search_sync_checkpoints
        SET
          deleted_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        RETURNING id
        `,
        [tenantId, id]
      );
      return res.rows.length > 0;
    });
  }
}
