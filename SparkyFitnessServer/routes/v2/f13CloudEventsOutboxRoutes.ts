import { Router, type Response } from 'express';
import {
  computeSha256Hex,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';
import {
  F13CloudEventsOutboxRepository,
  VALID_DISPATCH_STATUSES,
  type CloudEventDispatchStatus,
  type UpdateCloudEventOutboxInput,
} from '../../integrations/n8n/f13CloudEventsOutboxRepository.js';

export interface F13CloudEventsOutboxRouterDeps {
  repository?: F13CloudEventsOutboxRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

const DEFAULT_EVENT_SOURCE = '/sparkyfitness/r14-f13/cloudevents-outbox';
const DEFAULT_WORKFLOW_TARGET = 'n8n';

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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    return null;
  }
  return trimmed;
}

function enforceTenantResilience(
  resilience: TenantResilienceController,
  tenantId: string,
  res: Response
): boolean {
  if (!resilience.consumeRateToken(tenantId)) {
    res.setHeader('Retry-After', '1');
    sendError(
      res,
      429,
      'RATE_LIMITED',
      'Tenant rate limit exceeded for CloudEvents outbox.'
    );
    return false;
  }
  if (resilience.isCircuitOpen(tenantId)) {
    sendError(
      res,
      503,
      'CIRCUIT_OPEN',
      'CloudEvents outbox circuit breaker is open for this tenant.',
      { degraded: true }
    );
    return false;
  }
  return true;
}

export function createF13CloudEventsOutboxRouter(
  deps?: F13CloudEventsOutboxRouterDeps
): Router {
  const router = Router();
  const repository = deps?.repository ?? new F13CloudEventsOutboxRepository();
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readAuthGuard = createProdAuthGuard(deps?.authOptions);
  const writeAuthGuard = createProdAuthGuard({
    ...deps?.authOptions,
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
      service: 'r14-f13-cloudevents-outbox',
      cloudeventsSpecVersion: '1.0',
      routes: [
        '/api/v2/cloudevents-outbox',
        '/api/v2/rj_sparky_fitness/r03-cloudevents-durable-workflow-bridge',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/events', readAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    if (resilience.isTenantDegraded(tenantId)) {
      res.status(200).json({
        items: [],
        count: 0,
        degraded: true,
        reason: 'TENANT_DEGRADED_FALLBACK',
      });
      return;
    }

    let limit = 50;
    const rawLimit = req.query.limit;
    if (rawLimit !== undefined) {
      const parsedLimit = Number(rawLimit);
      if (
        !Number.isInteger(parsedLimit) ||
        parsedLimit < 1 ||
        parsedLimit > 200
      ) {
        sendError(
          res,
          400,
          'INVALID_QUERY',
          'Query parameter "limit" must be an integer between 1 and 200.'
        );
        return;
      }
      limit = parsedLimit;
    }

    try {
      const items = await repository.listByTenant(tenantId, limit);
      res.status(200).json({
        items,
        count: items.length,
        degraded: false,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to list CloudEvents outbox records.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  router.get('/events/:id', readAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    const id = readNonEmptyString(req.params.id, 128);
    if (!id) {
      sendError(res, 400, 'INVALID_ID', 'Event id parameter is required.');
      return;
    }

    try {
      const record = await repository.getById(tenantId, id);
      if (!record) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'CloudEvents outbox record not found.'
        );
        return;
      }
      res.status(200).json({
        item: record,
        cloudevent: record.cloudEvent,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to fetch CloudEvents outbox record.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  router.post('/events', writeAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    if (!isPlainRecord(req.body)) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Request body must be a JSON object.'
      );
      return;
    }

    const eventType = readNonEmptyString(
      req.body.eventType ?? req.body.type,
      200
    );
    if (!eventType) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Field "eventType" (or "type") must be a non-empty string up to 200 chars.'
      );
      return;
    }

    const eventSubject = readNonEmptyString(
      req.body.eventSubject ?? req.body.subject,
      255
    );
    if (!eventSubject) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Field "eventSubject" (or "subject") must be a non-empty string up to 255 chars.'
      );
      return;
    }

    const rawSource = req.body.eventSource ?? req.body.source;
    let eventSource = DEFAULT_EVENT_SOURCE;
    if (rawSource !== undefined) {
      const parsedSource = readNonEmptyString(rawSource, 255);
      if (!parsedSource) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "eventSource" (or "source") must be a non-empty string up to 255 chars.'
        );
        return;
      }
      eventSource = parsedSource;
    }

    const rawTarget = req.body.workflowTarget ?? req.body.workflow_target;
    let workflowTarget = DEFAULT_WORKFLOW_TARGET;
    if (rawTarget !== undefined) {
      const parsedTarget = readNonEmptyString(rawTarget, 128);
      if (!parsedTarget) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "workflowTarget" must be a non-empty string up to 128 chars.'
        );
        return;
      }
      workflowTarget = parsedTarget;
    }

    const rawData = req.body.data;
    if (!isPlainRecord(rawData)) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Field "data" must be a JSON object.'
      );
      return;
    }

    const headerKey = req.header('idempotency-key');
    const bodyKey = req.body.idempotencyKey;
    let idempotencyKey: string;
    if (headerKey !== undefined) {
      const parsedHeaderKey = readNonEmptyString(headerKey, 255);
      if (!parsedHeaderKey) {
        sendError(
          res,
          400,
          'INVALID_IDEMPOTENCY_KEY',
          'Header "Idempotency-Key" must be a non-empty string up to 255 chars.'
        );
        return;
      }
      idempotencyKey = parsedHeaderKey;
    } else if (bodyKey !== undefined) {
      const parsedBodyKey = readNonEmptyString(bodyKey, 255);
      if (!parsedBodyKey) {
        sendError(
          res,
          400,
          'INVALID_IDEMPOTENCY_KEY',
          'Field "idempotencyKey" must be a non-empty string up to 255 chars.'
        );
        return;
      }
      idempotencyKey = parsedBodyKey;
    } else {
      idempotencyKey = computeSha256Hex({
        tenantId,
        eventType,
        eventSource,
        eventSubject,
        workflowTarget,
        data: rawData,
      });
    }

    try {
      const result = await repository.enqueueOrReplay({
        tenantId,
        idempotencyKey,
        eventType,
        eventSource,
        eventSubject,
        workflowTarget,
        data: rawData,
      });

      res.setHeader('Idempotency-Replayed', result.replayed ? 'true' : 'false');
      res.status(result.replayed ? 200 : 201).json({
        item: result.record,
        cloudevent: result.record.cloudEvent,
        replayed: result.replayed,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to enqueue CloudEvent in transactional outbox.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  router.patch('/events/:id', writeAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    const id = readNonEmptyString(req.params.id, 128);
    if (!id) {
      sendError(res, 400, 'INVALID_ID', 'Event id parameter is required.');
      return;
    }

    if (!isPlainRecord(req.body)) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Request body must be a JSON object.'
      );
      return;
    }

    const rawExpectedVersion =
      req.body.expected_version ?? req.body.expectedVersion;
    if (
      typeof rawExpectedVersion !== 'number' ||
      !Number.isInteger(rawExpectedVersion) ||
      rawExpectedVersion < 1
    ) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'Field "expected_version" must be a positive integer.'
      );
      return;
    }

    const updateInput: UpdateCloudEventOutboxInput = {
      tenantId,
      id,
      expectedVersion: rawExpectedVersion,
    };
    let hasMutation = false;

    const rawStatus = req.body.dispatchStatus ?? req.body.dispatch_status;
    if (rawStatus !== undefined) {
      if (
        typeof rawStatus !== 'string' ||
        !VALID_DISPATCH_STATUSES.has(rawStatus as CloudEventDispatchStatus)
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "dispatchStatus" must be one of: pending, dispatched, delivered, failed, dead_letter.'
        );
        return;
      }
      updateInput.dispatchStatus = rawStatus as CloudEventDispatchStatus;
      hasMutation = true;
    }

    const rawAttemptCount = req.body.attemptCount ?? req.body.attempt_count;
    if (rawAttemptCount !== undefined) {
      if (
        typeof rawAttemptCount !== 'number' ||
        !Number.isInteger(rawAttemptCount) ||
        rawAttemptCount < 0
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "attemptCount" must be a non-negative integer.'
        );
        return;
      }
      updateInput.attemptCount = rawAttemptCount;
      hasMutation = true;
    }

    const rawLastError =
      'lastError' in req.body
        ? req.body.lastError
        : 'last_error' in req.body
          ? req.body.last_error
          : undefined;
    if (rawLastError !== undefined) {
      if (rawLastError !== null && typeof rawLastError !== 'string') {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "lastError" must be a string or null.'
        );
        return;
      }
      updateInput.lastError = rawLastError;
      hasMutation = true;
    }

    const rawTarget = req.body.workflowTarget ?? req.body.workflow_target;
    if (rawTarget !== undefined) {
      const parsedTarget = readNonEmptyString(rawTarget, 128);
      if (!parsedTarget) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "workflowTarget" must be a non-empty string up to 128 chars.'
        );
        return;
      }
      updateInput.workflowTarget = parsedTarget;
      hasMutation = true;
    }

    const rawDispatchedAt =
      'dispatchedAt' in req.body
        ? req.body.dispatchedAt
        : 'dispatched_at' in req.body
          ? req.body.dispatched_at
          : undefined;
    if (rawDispatchedAt !== undefined) {
      if (
        rawDispatchedAt !== null &&
        (typeof rawDispatchedAt !== 'string' ||
          Number.isNaN(Date.parse(rawDispatchedAt)))
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Field "dispatchedAt" must be a valid ISO timestamp string or null.'
        );
        return;
      }
      updateInput.dispatchedAt = rawDispatchedAt;
      hasMutation = true;
    }

    if (!hasMutation) {
      sendError(
        res,
        400,
        'INVALID_PAYLOAD',
        'At least one updatable field (dispatchStatus, attemptCount, lastError, workflowTarget, dispatchedAt) is required.'
      );
      return;
    }

    try {
      const updated = await repository.updateWithOptimisticLock(updateInput);
      if (!updated) {
        const existing = await repository.getById(tenantId, id);
        if (!existing) {
          sendError(
            res,
            404,
            'NOT_FOUND',
            'CloudEvents outbox record not found.'
          );
          return;
        }
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Optimistic lock conflict: expected_version does not match current version.',
          { currentVersion: existing.version }
        );
        return;
      }

      res.status(200).json({
        item: updated,
        cloudevent: updated.cloudEvent,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to update CloudEvents outbox record.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  router.delete('/events/:id', writeAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    const id = readNonEmptyString(req.params.id, 128);
    if (!id) {
      sendError(res, 400, 'INVALID_ID', 'Event id parameter is required.');
      return;
    }

    try {
      const deleted = await repository.softDelete(tenantId, id);
      if (!deleted) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'CloudEvents outbox record not found.'
        );
        return;
      }
      res.status(200).json({
        deleted: true,
        id,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to soft-delete CloudEvents outbox record.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  router.get('/events/:id/stream', readAuthGuard, async (req, res) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (!enforceTenantResilience(resilience, tenantId, res)) {
      return;
    }

    const id = readNonEmptyString(req.params.id, 128);
    if (!id) {
      sendError(res, 400, 'INVALID_ID', 'Event id parameter is required.');
      return;
    }

    try {
      const record = await repository.getById(tenantId, id);
      if (!record) {
        sendError(
          res,
          404,
          'NOT_FOUND',
          'CloudEvents outbox record not found.'
        );
        return;
      }

      writeSseEvents(res, [
        {
          event: 'cloudevent',
          data: record.cloudEvent,
        },
        {
          event: 'dispatch_status',
          data: {
            id: record.id,
            dispatchStatus: record.dispatchStatus,
            workflowTarget: record.workflowTarget,
            attemptCount: record.attemptCount,
            version: record.version,
            updatedAt: record.updatedAt,
          },
        },
        {
          event: 'complete',
          data: {
            id: record.id,
            streamClosed: true,
          },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        503,
        'OUTBOX_STORAGE_UNAVAILABLE',
        'Failed to stream CloudEvents outbox record.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
    }
  });

  return router;
}

export default createF13CloudEventsOutboxRouter();
