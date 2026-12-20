import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
  type DbClientFactory,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';
import {
  F14HybridSearchRepository,
  VALID_CHECKPOINT_STATUSES,
  fuseHybridRrf,
  type CheckpointStatus,
  type RankedDocumentHit,
} from '../../search/meili/f14HybridSearchRepository.js';

export const F14_CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.r24_hybrid_lexical_vector_search_adapter.v1';

export const F14_CLOUD_EVENT_SOURCE =
  '/api/v2/rj_sparky_fitness/r24-hybrid-lexical-vector-search-adapter';

export interface F14HybridSearchRouterDeps {
  repository?: F14HybridSearchRepository;
  clientFactory?: DbClientFactory;
  authOptions?: ProdAuthGuardOptions;
  resilience?: TenantResilienceController;
  resilienceOptions?: {
    maxTokens?: number;
    refillPerSec?: number;
    failureThreshold?: number;
    windowMs?: number;
  };
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: { code, message },
    ...(extra ?? {}),
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
    return value;
  }
  return null;
}

function parseNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return value;
  }
  return null;
}

function parseRankedHits(raw: unknown): RankedDocumentHit[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const hits: RankedDocumentHit[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) {
      return null;
    }
    const rawDocId = entry.docId ?? entry.doc_id;
    const rawRank = entry.rank;
    if (
      typeof rawDocId !== 'string' ||
      rawDocId.trim().length === 0 ||
      typeof rawRank !== 'number' ||
      !Number.isInteger(rawRank) ||
      rawRank < 1
    ) {
      return null;
    }
    const rawScore = entry.score;
    if (
      rawScore !== undefined &&
      (typeof rawScore !== 'number' || !Number.isFinite(rawScore))
    ) {
      return null;
    }
    const rawMeta = entry.metadata;
    if (rawMeta !== undefined && !isPlainObject(rawMeta)) {
      return null;
    }
    hits.push({
      docId: rawDocId.trim(),
      rank: rawRank,
      score: rawScore,
      metadata: rawMeta,
    });
  }
  return hits;
}

export function createF14HybridSearchRouter(
  deps?: F14HybridSearchRouterDeps
): Router {
  const router = Router();
  const repo =
    deps?.repository ?? new F14HybridSearchRepository(deps?.clientFactory);
  const resilience =
    deps?.resilience ?? new TenantResilienceController(deps?.resilienceOptions);

  const readAuthGuard = createProdAuthGuard(deps?.authOptions);
  const writeAuthGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requireWriteAccess: true,
  });

  router.use((_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const enforceTenantResilience = (
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant rate limit exceeded for hybrid search adapter.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant hybrid search circuit breaker is open.',
        { degraded: true }
      );
      return;
    }

    next();
  };

  router.get('/healthz', (_req: Request, res: Response): void => {
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F14',
      service: 'r24-hybrid-lexical-vector-search-adapter',
      routes: [
        '/api/v2/hybrid-search',
        '/api/v2/rj_sparky_fitness/r24-hybrid-lexical-vector-search-adapter',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/checkpoints',
    readAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;

      let limit = 50;
      if (req.query.limit !== undefined) {
        const parsed = Number(req.query.limit);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
          sendError(
            res,
            400,
            'INVALID_QUERY',
            'Query parameter limit must be an integer between 1 and 200.'
          );
          return;
        }
        limit = parsed;
      }

      try {
        const checkpoints = await repo.listByTenant(tenantId, limit);
        res.status(200).json({
          data: checkpoints,
          count: checkpoints.length,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to list search sync checkpoints.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.get(
    '/checkpoints/:id',
    readAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim() ?? '';

      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Checkpoint id is required.');
        return;
      }

      try {
        const checkpoint = await repo.getById(tenantId, id);
        if (!checkpoint) {
          sendError(res, 404, 'NOT_FOUND', 'Search sync checkpoint not found.');
          return;
        }
        res.status(200).json({
          data: checkpoint,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to retrieve search sync checkpoint.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.post(
    '/checkpoints',
    writeAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;

      if (!isPlainObject(req.body)) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Request body must be a JSON object.'
        );
        return;
      }

      const body = req.body;
      const rawIndexName = body.index_name ?? body.indexName;
      if (
        typeof rawIndexName !== 'string' ||
        rawIndexName.trim().length === 0 ||
        rawIndexName.trim().length > 128
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'index_name is required and must be a non-empty string up to 128 chars.'
        );
        return;
      }

      const rawNamespace =
        body.collection_namespace ?? body.collectionNamespace ?? 'default';
      if (
        typeof rawNamespace !== 'string' ||
        rawNamespace.trim().length === 0
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'collection_namespace must be a non-empty string.'
        );
        return;
      }

      const rawStatus = body.status ?? 'pending';
      if (
        typeof rawStatus !== 'string' ||
        !VALID_CHECKPOINT_STATUSES.has(rawStatus as CheckpointStatus)
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'status must be one of pending, syncing, synced, degraded, or failed.'
        );
        return;
      }

      const bm25Weight = parseFiniteNumber(
        body.bm25_weight ?? body.bm25Weight ?? 0.5
      );
      const vectorWeight = parseFiniteNumber(
        body.vector_weight ?? body.vectorWeight ?? 0.5
      );
      if (
        bm25Weight === null ||
        vectorWeight === null ||
        bm25Weight < 0 ||
        vectorWeight < 0 ||
        bm25Weight + vectorWeight <= 0
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'bm25_weight and vector_weight must be non-negative numbers with positive sum.'
        );
        return;
      }

      const rawCursor = body.last_synced_cursor ?? body.lastSyncedCursor ?? '';
      if (typeof rawCursor !== 'string') {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'last_synced_cursor must be a string.'
        );
        return;
      }

      const documentsIndexed = parseNonNegativeInt(
        body.documents_indexed ?? body.documentsIndexed ?? 0
      );
      if (documentsIndexed === null) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'documents_indexed must be a non-negative integer.'
        );
        return;
      }

      const vectorDimensions = parsePositiveInt(
        body.vector_dimensions ?? body.vectorDimensions ?? 768
      );
      if (vectorDimensions === null) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'vector_dimensions must be a positive integer.'
        );
        return;
      }

      const rawMetadata = body.metadata ?? {};
      if (!isPlainObject(rawMetadata)) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'metadata must be a JSON object.'
        );
        return;
      }

      const headerIdemKey = req.header('idempotency-key');
      const bodyIdemKey = body.idempotency_key ?? body.idempotencyKey;
      let idempotencyKey: string | undefined;
      if (headerIdemKey !== undefined) {
        if (headerIdemKey.trim().length === 0) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'Idempotency-Key header cannot be blank.'
          );
          return;
        }
        idempotencyKey = headerIdemKey.trim();
      } else if (bodyIdemKey !== undefined) {
        if (
          typeof bodyIdemKey !== 'string' ||
          bodyIdemKey.trim().length === 0
        ) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'idempotency_key must be a non-empty string.'
          );
          return;
        }
        idempotencyKey = bodyIdemKey.trim();
      }

      try {
        const result = await repo.createOrReplayCheckpoint({
          tenantId,
          indexName: rawIndexName.trim(),
          collectionNamespace: rawNamespace.trim(),
          status: rawStatus as CheckpointStatus,
          bm25Weight,
          vectorWeight,
          lastSyncedCursor: rawCursor,
          documentsIndexed,
          vectorDimensions,
          idempotencyKey,
          metadata: rawMetadata,
        });

        if (result.conflict) {
          sendError(
            res,
            409,
            'IDEMPOTENCY_CONFLICT',
            'Idempotency-Key was already used with a different checkpoint payload.'
          );
          return;
        }

        const event = buildCloudEvent(
          F14_CLOUD_EVENT_TYPE,
          F14_CLOUD_EVENT_SOURCE,
          result.record.id,
          {
            action: result.replayed
              ? 'checkpoint.replayed'
              : 'checkpoint.created',
            checkpointId: result.record.id,
            tenantId,
            indexName: result.record.indexName,
            status: result.record.status,
            version: result.record.version,
          }
        );

        res.status(result.replayed ? 200 : 201).json({
          data: result.record,
          replayed: result.replayed,
          event,
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to create search sync checkpoint.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.post(
    '/fuse',
    readAuthGuard,
    enforceTenantResilience,
    (req: Request, res: Response): void => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;

      if (!isPlainObject(req.body)) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Request body must be a JSON object.'
        );
        return;
      }

      const body = req.body;
      const bm25Ranks = parseRankedHits(body.bm25_ranks ?? body.bm25Ranks);
      const vectorRanks = parseRankedHits(
        body.vector_ranks ?? body.vectorRanks
      );
      if (bm25Ranks === null || vectorRanks === null) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'bm25_ranks and vector_ranks must be arrays of { docId, rank } with positive integer ranks.'
        );
        return;
      }

      const bm25Weight = parseFiniteNumber(
        body.bm25_weight ?? body.bm25Weight ?? 0.5
      );
      const vectorWeight = parseFiniteNumber(
        body.vector_weight ?? body.vectorWeight ?? 0.5
      );
      const rrfK = parsePositiveInt(body.rrf_k ?? body.rrfK ?? 60);

      if (
        bm25Weight === null ||
        vectorWeight === null ||
        bm25Weight < 0 ||
        vectorWeight < 0 ||
        bm25Weight + vectorWeight <= 0 ||
        rrfK === null
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Weights must be non-negative with positive sum and rrf_k must be a positive integer.'
        );
        return;
      }

      const degraded = resilience.isTenantDegraded(tenantId);
      const effectiveBm25Weight = degraded ? 1 : bm25Weight;
      const effectiveVectorWeight = degraded ? 0 : vectorWeight;
      const fallbackMode = degraded ? 'lexical_only' : 'hybrid_rrf';

      const fused = fuseHybridRrf(
        bm25Ranks,
        vectorRanks,
        effectiveBm25Weight,
        effectiveVectorWeight,
        rrfK
      );

      res.status(200).json({
        data: fused,
        count: fused.length,
        weights: {
          bm25: effectiveBm25Weight,
          vector: effectiveVectorWeight,
          rrfK,
        },
        degraded,
        fallbackMode,
      });
    }
  );

  router.patch(
    '/checkpoints/:id',
    writeAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim() ?? '';

      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Checkpoint id is required.');
        return;
      }

      if (!isPlainObject(req.body)) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Request body must be a JSON object.'
        );
        return;
      }

      const body = req.body;
      const expectedVersion = parsePositiveInt(
        body.expected_version ?? body.expectedVersion
      );
      if (expectedVersion === null) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'expected_version is required and must be a positive integer.'
        );
        return;
      }

      let status: CheckpointStatus | undefined;
      if (body.status !== undefined) {
        if (
          typeof body.status !== 'string' ||
          !VALID_CHECKPOINT_STATUSES.has(body.status as CheckpointStatus)
        ) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'status must be one of pending, syncing, synced, degraded, or failed.'
          );
          return;
        }
        status = body.status as CheckpointStatus;
      }

      let bm25Weight: number | undefined;
      if (body.bm25_weight !== undefined || body.bm25Weight !== undefined) {
        const parsed = parseFiniteNumber(body.bm25_weight ?? body.bm25Weight);
        if (parsed === null || parsed < 0) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'bm25_weight must be a finite non-negative number.'
          );
          return;
        }
        bm25Weight = parsed;
      }

      let vectorWeight: number | undefined;
      if (body.vector_weight !== undefined || body.vectorWeight !== undefined) {
        const parsed = parseFiniteNumber(
          body.vector_weight ?? body.vectorWeight
        );
        if (parsed === null || parsed < 0) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'vector_weight must be a finite non-negative number.'
          );
          return;
        }
        vectorWeight = parsed;
      }

      if (
        bm25Weight !== undefined &&
        vectorWeight !== undefined &&
        bm25Weight + vectorWeight <= 0
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Sum of bm25_weight and vector_weight must be greater than zero.'
        );
        return;
      }

      let lastSyncedCursor: string | undefined;
      if (
        body.last_synced_cursor !== undefined ||
        body.lastSyncedCursor !== undefined
      ) {
        const raw = body.last_synced_cursor ?? body.lastSyncedCursor;
        if (typeof raw !== 'string') {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'last_synced_cursor must be a string.'
          );
          return;
        }
        lastSyncedCursor = raw;
      }

      let documentsIndexed: number | undefined;
      if (
        body.documents_indexed !== undefined ||
        body.documentsIndexed !== undefined
      ) {
        const parsed = parseNonNegativeInt(
          body.documents_indexed ?? body.documentsIndexed
        );
        if (parsed === null) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'documents_indexed must be a non-negative integer.'
          );
          return;
        }
        documentsIndexed = parsed;
      }

      let vectorDimensions: number | undefined;
      if (
        body.vector_dimensions !== undefined ||
        body.vectorDimensions !== undefined
      ) {
        const parsed = parsePositiveInt(
          body.vector_dimensions ?? body.vectorDimensions
        );
        if (parsed === null) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'vector_dimensions must be a positive integer.'
          );
          return;
        }
        vectorDimensions = parsed;
      }

      let metadata: Record<string, unknown> | undefined;
      if (body.metadata !== undefined) {
        if (!isPlainObject(body.metadata)) {
          sendError(
            res,
            400,
            'INVALID_PAYLOAD',
            'metadata must be a JSON object.'
          );
          return;
        }
        metadata = body.metadata;
      }

      if (
        status === undefined &&
        bm25Weight === undefined &&
        vectorWeight === undefined &&
        lastSyncedCursor === undefined &&
        documentsIndexed === undefined &&
        vectorDimensions === undefined &&
        metadata === undefined
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'At least one updatable checkpoint field must be provided.'
        );
        return;
      }

      try {
        const existing = await repo.getById(tenantId, id);
        if (!existing) {
          sendError(res, 404, 'NOT_FOUND', 'Search sync checkpoint not found.');
          return;
        }

        const updated = await repo.updateWithOptimisticLock({
          tenantId,
          id,
          expectedVersion,
          status,
          bm25Weight,
          vectorWeight,
          lastSyncedCursor,
          documentsIndexed,
          vectorDimensions,
          metadata,
        });

        if (!updated) {
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Optimistic lock failed: checkpoint version mismatch.',
            { currentVersion: existing.version }
          );
          return;
        }

        const event = buildCloudEvent(
          F14_CLOUD_EVENT_TYPE,
          F14_CLOUD_EVENT_SOURCE,
          updated.id,
          {
            action: 'checkpoint.updated',
            checkpointId: updated.id,
            tenantId,
            status: updated.status,
            version: updated.version,
          }
        );

        res.status(200).json({
          data: updated,
          event,
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to update search sync checkpoint.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.delete(
    '/checkpoints/:id',
    writeAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim() ?? '';

      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Checkpoint id is required.');
        return;
      }

      try {
        const deleted = await repo.softDelete(tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'Search sync checkpoint not found.');
          return;
        }

        const event = buildCloudEvent(
          F14_CLOUD_EVENT_TYPE,
          F14_CLOUD_EVENT_SOURCE,
          id,
          {
            action: 'checkpoint.deleted',
            checkpointId: id,
            tenantId,
          }
        );

        res.status(200).json({
          deleted: true,
          id,
          event,
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to delete search sync checkpoint.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.get(
    '/checkpoints/:id/stream',
    readAuthGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim() ?? '';

      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Checkpoint id is required.');
        return;
      }

      try {
        const checkpoint = await repo.getById(tenantId, id);
        if (!checkpoint) {
          sendError(res, 404, 'NOT_FOUND', 'Search sync checkpoint not found.');
          return;
        }

        const event = buildCloudEvent(
          F14_CLOUD_EVENT_TYPE,
          F14_CLOUD_EVENT_SOURCE,
          checkpoint.id,
          {
            action: 'checkpoint.stream_snapshot',
            checkpointId: checkpoint.id,
            tenantId,
            indexName: checkpoint.indexName,
            status: checkpoint.status,
            version: checkpoint.version,
          }
        );

        writeSseEvents(res, [
          { event: 'checkpoint.snapshot', data: checkpoint },
          { event: 'cloudevent', data: event },
          {
            event: 'stream.complete',
            data: {
              id: checkpoint.id,
              version: checkpoint.version,
              degraded: resilience.isTenantDegraded(tenantId),
            },
          },
        ]);
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'STORAGE_UNAVAILABLE',
          'Unable to stream search sync checkpoint.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  return router;
}

export default createF14HybridSearchRouter();
