import { Router, type Request, type Response } from 'express';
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
  F15CiQualityRepository,
  IdempotencyConflictError,
  type CiQualityStatus,
  type CreateCiQualitySnapshotInput,
  type UpdateCiQualitySnapshotInput,
} from '../../tests/ci-suite/f15CiQualityRepository.js';

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.automated_contract_load_regression_ci_suite.v1';
const CLOUD_EVENT_SOURCE = '/api/v2/ci-quality';

const ALLOWED_STATUSES = new Set<CiQualityStatus>([
  'passed',
  'failed',
  'degraded',
  'running',
  'cancelled',
]);

export interface F15CiQualityRouterDeps {
  repository?: F15CiQualityRepository;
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPercentage(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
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

function validateCreatePayload(
  body: unknown,
  tenantId: string,
  idempotencyKey: string | null
):
  | { ok: true; input: CreateCiQualitySnapshotInput }
  | { ok: false; errors: string[] } {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors: string[] = [];

  const suiteName =
    typeof body.suite_name === 'string' ? body.suite_name.trim() : '';
  if (suiteName.length === 0 || suiteName.length > 128) {
    errors.push('suite_name must be a non-empty string (max 128 chars).');
  }

  const commitSha =
    typeof body.commit_sha === 'string' ? body.commit_sha.trim() : '';
  if (commitSha.length < 4 || commitSha.length > 64) {
    errors.push('commit_sha must be a string between 4 and 64 characters.');
  }

  let branch = 'main';
  if (body.branch !== undefined) {
    if (typeof body.branch !== 'string' || body.branch.trim().length === 0) {
      errors.push('branch must be a non-empty string when provided.');
    } else {
      branch = body.branch.trim();
    }
  }

  let environment = 'ci';
  if (body.environment !== undefined) {
    if (
      typeof body.environment !== 'string' ||
      body.environment.trim().length === 0
    ) {
      errors.push('environment must be a non-empty string when provided.');
    } else {
      environment = body.environment.trim();
    }
  }

  let status: CiQualityStatus = 'passed';
  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as CiQualityStatus)
    ) {
      errors.push(
        'status must be one of passed, failed, degraded, running, cancelled.'
      );
    } else {
      status = body.status as CiQualityStatus;
    }
  }

  const testsPassed = body.tests_passed ?? 0;
  if (!isNonNegativeInt(testsPassed)) {
    errors.push('tests_passed must be a non-negative integer.');
  }

  const testsFailed = body.tests_failed ?? 0;
  if (!isNonNegativeInt(testsFailed)) {
    errors.push('tests_failed must be a non-negative integer.');
  }

  const testsSkipped = body.tests_skipped ?? 0;
  if (!isNonNegativeInt(testsSkipped)) {
    errors.push('tests_skipped must be a non-negative integer.');
  }

  const p95LatencyMs = body.p95_latency_ms ?? 0;
  if (!isNonNegativeFinite(p95LatencyMs)) {
    errors.push('p95_latency_ms must be a non-negative number.');
  }

  const errorRatePct = body.error_rate_pct ?? 0;
  if (!isPercentage(errorRatePct)) {
    errors.push('error_rate_pct must be a number between 0 and 100.');
  }

  const coveragePct = body.coverage_pct ?? 0;
  if (!isPercentage(coveragePct)) {
    errors.push('coverage_pct must be a number between 0 and 100.');
  }

  const contractViolations = body.contract_violations ?? 0;
  if (!isNonNegativeInt(contractViolations)) {
    errors.push('contract_violations must be a non-negative integer.');
  }

  const regressionCount = body.regression_count ?? 0;
  if (!isNonNegativeInt(regressionCount)) {
    errors.push('regression_count must be a non-negative integer.');
  }

  let metrics: Record<string, unknown> = {};
  if (body.metrics !== undefined) {
    if (!isPlainObject(body.metrics)) {
      errors.push('metrics must be a JSON object when provided.');
    } else {
      metrics = body.metrics;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const derivedStatus: CiQualityStatus =
    (testsFailed as number) > 0 ? 'failed' : status;

  return {
    ok: true,
    input: {
      tenantId,
      suiteName,
      commitSha,
      branch,
      environment,
      status: derivedStatus,
      testsPassed: testsPassed as number,
      testsFailed: testsFailed as number,
      testsSkipped: testsSkipped as number,
      p95LatencyMs: p95LatencyMs as number,
      errorRatePct: errorRatePct as number,
      coveragePct: coveragePct as number,
      contractViolations: contractViolations as number,
      regressionCount: regressionCount as number,
      metrics,
      idempotencyKey,
    },
  };
}

function validatePatchPayload(
  body: unknown,
  tenantId: string,
  id: string
):
  | { ok: true; input: UpdateCiQualitySnapshotInput }
  | { ok: false; errors: string[] } {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors: string[] = [];
  const expectedVersion = body.expected_version;
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 1
  ) {
    errors.push('expected_version must be an integer >= 1.');
  }

  const input: UpdateCiQualitySnapshotInput = {
    tenantId,
    id,
    expectedVersion: typeof expectedVersion === 'number' ? expectedVersion : 1,
  };

  let mutableFields = 0;

  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as CiQualityStatus)
    ) {
      errors.push(
        'status must be one of passed, failed, degraded, running, cancelled.'
      );
    } else {
      input.status = body.status as CiQualityStatus;
      mutableFields += 1;
    }
  }

  if (body.tests_passed !== undefined) {
    if (!isNonNegativeInt(body.tests_passed)) {
      errors.push('tests_passed must be a non-negative integer.');
    } else {
      input.testsPassed = body.tests_passed;
      mutableFields += 1;
    }
  }

  if (body.tests_failed !== undefined) {
    if (!isNonNegativeInt(body.tests_failed)) {
      errors.push('tests_failed must be a non-negative integer.');
    } else {
      input.testsFailed = body.tests_failed;
      mutableFields += 1;
    }
  }

  if (body.tests_skipped !== undefined) {
    if (!isNonNegativeInt(body.tests_skipped)) {
      errors.push('tests_skipped must be a non-negative integer.');
    } else {
      input.testsSkipped = body.tests_skipped;
      mutableFields += 1;
    }
  }

  if (body.p95_latency_ms !== undefined) {
    if (!isNonNegativeFinite(body.p95_latency_ms)) {
      errors.push('p95_latency_ms must be a non-negative number.');
    } else {
      input.p95LatencyMs = body.p95_latency_ms;
      mutableFields += 1;
    }
  }

  if (body.error_rate_pct !== undefined) {
    if (!isPercentage(body.error_rate_pct)) {
      errors.push('error_rate_pct must be a number between 0 and 100.');
    } else {
      input.errorRatePct = body.error_rate_pct;
      mutableFields += 1;
    }
  }

  if (body.coverage_pct !== undefined) {
    if (!isPercentage(body.coverage_pct)) {
      errors.push('coverage_pct must be a number between 0 and 100.');
    } else {
      input.coveragePct = body.coverage_pct;
      mutableFields += 1;
    }
  }

  if (body.contract_violations !== undefined) {
    if (!isNonNegativeInt(body.contract_violations)) {
      errors.push('contract_violations must be a non-negative integer.');
    } else {
      input.contractViolations = body.contract_violations;
      mutableFields += 1;
    }
  }

  if (body.regression_count !== undefined) {
    if (!isNonNegativeInt(body.regression_count)) {
      errors.push('regression_count must be a non-negative integer.');
    } else {
      input.regressionCount = body.regression_count;
      mutableFields += 1;
    }
  }

  if (body.metrics !== undefined) {
    if (!isPlainObject(body.metrics)) {
      errors.push('metrics must be a JSON object when provided.');
    } else {
      input.metrics = body.metrics;
      mutableFields += 1;
    }
  }

  if (mutableFields === 0) {
    errors.push('At least one updatable snapshot field is required.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, input };
}

export function createF15CiQualityRouter(
  deps?: F15CiQualityRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ?? new F15CiQualityRepository(deps?.clientFactory);
  const resilience =
    deps?.resilience ?? new TenantResilienceController(deps?.resilienceOptions);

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

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const enforceTenantResilience = (
    tenantId: string,
    res: Response
  ): boolean => {
    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant rate limit exceeded for CI quality suite.'
      );
      return false;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant circuit breaker is open; CI quality backend temporarily degraded.',
        { degraded: true }
      );
      return false;
    }
    return true;
  };

  const handleBackendFailure = (
    tenantId: string,
    res: Response,
    fallbackList?: boolean
  ): void => {
    const opened = resilience.recordFailure(tenantId);
    if (fallbackList && resilience.isTenantDegraded(tenantId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        data: [],
        count: 0,
        degraded: true,
        fallback: true,
      });
      return;
    }
    if (opened || resilience.isTenantDegraded(tenantId)) {
      sendError(
        res,
        503,
        'SERVICE_DEGRADED',
        'CI quality backend is degraded for this tenant.',
        { degraded: true }
      );
      return;
    }
    sendError(
      res,
      500,
      'INTERNAL_ERROR',
      'Failed to process CI quality request.'
    );
  };

  router.get('/healthz', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F15',
      service: 'automated-contract-load-regression-ci-suite',
      routes: [
        '/api/v2/ci-quality',
        '/api/v2/rj_sparky_fitness/automated-contract-load-regression-ci-suite',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/snapshots',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      let limit = 50;
      if (req.query.limit !== undefined) {
        const parsedLimit = Number(req.query.limit);
        if (
          !Number.isInteger(parsedLimit) ||
          parsedLimit < 1 ||
          parsedLimit > 200
        ) {
          sendError(
            res,
            400,
            'INVALID_QUERY',
            'limit must be an integer between 1 and 200.'
          );
          return;
        }
        limit = parsedLimit;
      }

      try {
        const records = await repository.listByTenant(tenantId, limit);
        res.status(200).json({
          data: records,
          count: records.length,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        handleBackendFailure(tenantId, res, true);
      }
    }
  );

  router.get(
    '/snapshots/:id',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Snapshot id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'CI quality snapshot not found.');
          return;
        }
        res.status(200).json({
          data: record,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  router.post(
    '/snapshots',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const rawIdempotencyKey = req.header('idempotency-key');
      const idempotencyKey =
        rawIdempotencyKey && rawIdempotencyKey.trim().length > 0
          ? rawIdempotencyKey.trim()
          : null;

      const validated = validateCreatePayload(
        req.body,
        tenantId,
        idempotencyKey
      );
      if (!validated.ok) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'CI quality snapshot payload failed validation.',
          { details: validated.errors }
        );
        return;
      }

      try {
        const { record, replayed } = await repository.createOrReplaySnapshot(
          validated.input
        );
        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `snapshot/${record.id}`,
          {
            snapshotId: record.id,
            tenantId: record.tenant_id,
            suiteName: record.suite_name,
            commitSha: record.commit_sha,
            status: record.status,
            testsPassed: record.tests_passed,
            testsFailed: record.tests_failed,
            version: record.version,
            replayed,
          }
        );

        if (replayed) {
          res.setHeader('Idempotency-Replayed', 'true');
        }

        res.status(replayed ? 200 : 201).json({
          data: record,
          event,
          idempotentReplay: replayed,
        });
      } catch (err: unknown) {
        if (err instanceof IdempotencyConflictError) {
          sendError(res, 409, err.code, err.message);
          return;
        }
        handleBackendFailure(tenantId, res);
      }
    }
  );

  router.patch(
    '/snapshots/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Snapshot id is required.');
        return;
      }

      const validated = validatePatchPayload(req.body, tenantId, id);
      if (!validated.ok) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'CI quality snapshot update failed validation.',
          { details: validated.errors }
        );
        return;
      }

      try {
        const updated = await repository.updateWithOptimisticLock(
          validated.input
        );
        if (!updated) {
          const existing = await repository.getById(tenantId, id);
          if (!existing) {
            sendError(res, 404, 'NOT_FOUND', 'CI quality snapshot not found.');
            return;
          }
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Snapshot version conflict; reload the latest version and retry.',
            { current_version: existing.version }
          );
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `snapshot/${updated.id}`,
          {
            snapshotId: updated.id,
            tenantId: updated.tenant_id,
            suiteName: updated.suite_name,
            commitSha: updated.commit_sha,
            status: updated.status,
            testsPassed: updated.tests_passed,
            testsFailed: updated.tests_failed,
            version: updated.version,
            updated: true,
          }
        );

        res.status(200).json({
          data: updated,
          event,
        });
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  router.delete(
    '/snapshots/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Snapshot id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'CI quality snapshot not found.');
          return;
        }
        res.status(200).json({
          deleted: true,
          id,
        });
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  router.get(
    '/snapshots/:id/stream',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Snapshot id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'CI quality snapshot not found.');
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `snapshot/${record.id}`,
          {
            snapshotId: record.id,
            tenantId: record.tenant_id,
            suiteName: record.suite_name,
            commitSha: record.commit_sha,
            status: record.status,
            testsPassed: record.tests_passed,
            testsFailed: record.tests_failed,
            version: record.version,
          }
        );

        writeSseEvents(res, [
          { event: 'snapshot.state', data: record },
          { event: 'snapshot.cloudevent', data: event },
        ]);
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  return router;
}

export default createF15CiQualityRouter();
