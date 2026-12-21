import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  TenantResilienceController,
  writeSseEvents,
  type DbClientFactory,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';
import {
  computeTenantHashBucket,
  F17StoragePartitionRepository,
} from '../../db/storage/f17StoragePartitionRepository.js';

const CLOUDEVENT_TYPE =
  'com.vitatalent.r14.postgres_object_store_partitioning_backup.v1';
const CLOUDEVENT_SOURCE = '/api/v2/storage-partitions';

const backupPolicySchema = z.object({
  retentionDays: z.number().int().min(1).max(3650),
  pitrEnabled: z.boolean(),
  snapshotCron: z.string().trim().min(5).max(64),
  encryptionKmsKey: z.string().trim().min(1).max(255).optional(),
});

const storageBackendSchema = z.enum([
  'postgres_range',
  'postgres_hash',
  'object_store_s3',
  'object_store_gcs',
]);

const storagePartitionStatusSchema = z.enum([
  'scheduled',
  'active',
  'backing_up',
  'verified',
  'archived',
  'failed',
]);

const createPartitionSchema = z
  .object({
    partitionKey: z.string().trim().min(1).max(128),
    storageBackend: storageBackendSchema,
    tableOrBucket: z.string().trim().min(1).max(255),
    tenantHashBucket: z.number().int().min(0).max(1023).optional(),
    rangeStart: z.string().datetime({ offset: true }),
    rangeEnd: z.string().datetime({ offset: true }),
    backupPolicy: backupPolicySchema,
    backupStatus: storagePartitionStatusSchema.optional(),
  })
  .refine(
    (data) =>
      new Date(data.rangeEnd).getTime() > new Date(data.rangeStart).getTime(),
    {
      message: 'rangeEnd must be strictly after rangeStart.',
      path: ['rangeEnd'],
    }
  );

const updatePartitionSchema = z
  .object({
    expected_version: z.number().int().min(1),
    backupStatus: storagePartitionStatusSchema.optional(),
    backupPolicy: backupPolicySchema.optional(),
    rangeEnd: z.string().datetime({ offset: true }).optional(),
    lastBackupChecksum: z.string().trim().min(8).max(128).optional(),
    lastBackupAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine(
    (data) =>
      data.backupStatus !== undefined ||
      data.backupPolicy !== undefined ||
      data.rangeEnd !== undefined ||
      data.lastBackupChecksum !== undefined ||
      data.lastBackupAt !== undefined,
    {
      message: 'At least one mutable partition field must be provided.',
    }
  );

export interface F17StoragePartitionRouterDeps {
  repository?: F17StoragePartitionRepository;
  dbClientFactory?: DbClientFactory;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function sendJsonError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: {
      code,
      message,
      ...(extra ?? {}),
    },
  });
}

function enforceRateLimit(
  resilience: TenantResilienceController,
  tenantId: string,
  res: Response
): boolean {
  if (!resilience.consumeRateToken(tenantId)) {
    res.setHeader('Retry-After', '1');
    sendJsonError(
      res,
      429,
      'RATE_LIMITED',
      'Per-tenant request rate limit exceeded for storage partition API.'
    );
    return false;
  }
  return true;
}

export function createF17StoragePartitionRouter(
  deps?: F17StoragePartitionRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ??
    new F17StoragePartitionRepository(deps?.dbClientFactory);
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['member'],
    requireWriteAccess: true,
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F17',
      service: 'postgres-object-store-partitioning-backup',
      table: 'public.r14_f17_storage_partition_catalog',
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/partitions', readGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      res.setHeader('X-Degraded-Mode', 'true');
      res.status(200).json({
        degraded: true,
        partitions: [],
        reason: 'TENANT_CIRCUIT_OPEN_OR_DEGRADED',
      });
      return;
    }

    const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;

    try {
      const partitions = await repository.listByTenant(tenantId, limit);
      res.status(200).json({
        degraded: false,
        partitions,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to list storage partitions.'
      );
    }
  });

  router.get('/partitions/:id', readGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const partitionId = String(req.params.id ?? '').trim();

    if (!partitionId) {
      sendJsonError(res, 400, 'INVALID_ID', 'Partition ID is required.');
      return;
    }

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      sendJsonError(
        res,
        503,
        'TENANT_DEGRADED',
        'Storage partition catalog is temporarily degraded for this tenant.'
      );
      return;
    }

    try {
      const partition = await repository.getById(tenantId, partitionId);
      if (!partition) {
        sendJsonError(res, 404, 'NOT_FOUND', 'Storage partition not found.');
        return;
      }
      res.status(200).json({ partition });
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to retrieve storage partition.'
      );
    }
  });

  router.post('/partitions', writeGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      sendJsonError(
        res,
        503,
        'TENANT_DEGRADED',
        'Storage partition registration paused while tenant circuit is open.'
      );
      return;
    }

    const parsed = createPartitionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJsonError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Invalid storage partition registration payload.',
        { issues: parsed.error.issues }
      );
      return;
    }

    const rawIdempotencyKey = req.header('idempotency-key');
    const idempotencyKey =
      rawIdempotencyKey && rawIdempotencyKey.trim().length > 0
        ? rawIdempotencyKey.trim()
        : undefined;

    const tenantHashBucket =
      parsed.data.tenantHashBucket ?? computeTenantHashBucket(tenantId);

    try {
      const result = await repository.createOrReplayPartition({
        tenantId,
        partitionKey: parsed.data.partitionKey,
        storageBackend: parsed.data.storageBackend,
        tableOrBucket: parsed.data.tableOrBucket,
        tenantHashBucket,
        rangeStart: parsed.data.rangeStart,
        rangeEnd: parsed.data.rangeEnd,
        backupPolicy: parsed.data.backupPolicy,
        backupStatus: parsed.data.backupStatus,
        idempotencyKey,
      });

      if (result.payloadMismatch) {
        sendJsonError(
          res,
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was already used with a different partition payload.'
        );
        return;
      }

      const event = buildCloudEvent(
        CLOUDEVENT_TYPE,
        CLOUDEVENT_SOURCE,
        result.record.id,
        {
          action: result.replayed ? 'replayed' : 'registered',
          tenantId,
          partitionId: result.record.id,
          partitionKey: result.record.partitionKey,
          storageBackend: result.record.storageBackend,
          tableOrBucket: result.record.tableOrBucket,
          tenantHashBucket: result.record.tenantHashBucket,
          rangeStart: result.record.rangeStart,
          rangeEnd: result.record.rangeEnd,
          version: result.record.version,
        }
      );

      res.status(result.replayed ? 200 : 201).json({
        partition: result.record,
        replayed: result.replayed,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to register storage partition.'
      );
    }
  });

  router.patch('/partitions/:id', writeGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const partitionId = String(req.params.id ?? '').trim();

    if (!partitionId) {
      sendJsonError(res, 400, 'INVALID_ID', 'Partition ID is required.');
      return;
    }

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      sendJsonError(
        res,
        503,
        'TENANT_DEGRADED',
        'Storage partition updates paused while tenant circuit is open.'
      );
      return;
    }

    const parsed = updatePartitionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJsonError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Invalid storage partition update payload.',
        { issues: parsed.error.issues }
      );
      return;
    }

    try {
      const updated = await repository.updateWithOptimisticLock({
        tenantId,
        id: partitionId,
        expected_version: parsed.data.expected_version,
        backupStatus: parsed.data.backupStatus,
        backupPolicy: parsed.data.backupPolicy,
        rangeEnd: parsed.data.rangeEnd,
        lastBackupChecksum: parsed.data.lastBackupChecksum,
        lastBackupAt: parsed.data.lastBackupAt,
      });

      if (!updated) {
        const existing = await repository.getById(tenantId, partitionId);
        if (!existing) {
          sendJsonError(res, 404, 'NOT_FOUND', 'Storage partition not found.');
          return;
        }
        sendJsonError(
          res,
          409,
          'VERSION_CONFLICT',
          'Optimistic lock conflict: expected_version does not match current partition version.',
          { currentVersion: existing.version }
        );
        return;
      }

      const event = buildCloudEvent(
        CLOUDEVENT_TYPE,
        CLOUDEVENT_SOURCE,
        updated.id,
        {
          action: 'updated',
          tenantId,
          partitionId: updated.id,
          backupStatus: updated.backupStatus,
          version: updated.version,
        }
      );

      res.status(200).json({
        partition: updated,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to update storage partition.'
      );
    }
  });

  router.delete('/partitions/:id', writeGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const partitionId = String(req.params.id ?? '').trim();

    if (!partitionId) {
      sendJsonError(res, 400, 'INVALID_ID', 'Partition ID is required.');
      return;
    }

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      sendJsonError(
        res,
        503,
        'TENANT_DEGRADED',
        'Storage partition deletion paused while tenant circuit is open.'
      );
      return;
    }

    try {
      const deleted = await repository.softDelete(tenantId, partitionId);
      if (!deleted) {
        sendJsonError(res, 404, 'NOT_FOUND', 'Storage partition not found.');
        return;
      }

      const event = buildCloudEvent(
        CLOUDEVENT_TYPE,
        CLOUDEVENT_SOURCE,
        deleted.id,
        {
          action: 'deleted',
          tenantId,
          partitionId: deleted.id,
          deletedAt: deleted.deletedAt,
          version: deleted.version,
        }
      );

      res.status(200).json({
        deleted: true,
        partition: deleted,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to delete storage partition.'
      );
    }
  });

  router.get('/partitions/:id/stream', readGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const partitionId = String(req.params.id ?? '').trim();

    if (!partitionId) {
      sendJsonError(res, 400, 'INVALID_ID', 'Partition ID is required.');
      return;
    }

    if (!enforceRateLimit(resilience, tenantId, res)) {
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      sendJsonError(
        res,
        503,
        'TENANT_DEGRADED',
        'Storage partition SSE stream unavailable while tenant circuit is open.'
      );
      return;
    }

    try {
      const partition = await repository.getById(tenantId, partitionId);
      if (!partition) {
        sendJsonError(res, 404, 'NOT_FOUND', 'Storage partition not found.');
        return;
      }

      const event = buildCloudEvent(
        CLOUDEVENT_TYPE,
        CLOUDEVENT_SOURCE,
        partition.id,
        {
          action: 'stream_snapshot',
          tenantId,
          partitionId: partition.id,
          backupStatus: partition.backupStatus,
          version: partition.version,
        }
      );

      writeSseEvents(res, [
        { event: 'partition.snapshot', data: partition },
        { event: 'partition.cloudevent', data: event },
        {
          event: 'partition.complete',
          data: {
            partitionId: partition.id,
            backupStatus: partition.backupStatus,
            version: partition.version,
          },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      sendJsonError(
        res,
        503,
        'STORAGE_CATALOG_UNAVAILABLE',
        'Unable to stream storage partition state.'
      );
    }
  });

  return router;
}

export default createF17StoragePartitionRouter();
