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
  F19OnboardingImporterRepository,
  IdempotencyConflictError,
  type CreateOnboardingSessionInput,
  type ImportSourcePlatform,
  type OnboardingSessionStatus,
  type UpdateOnboardingSessionInput,
} from '../../ux/onboarding/f19OnboardingImporterRepository.js';

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.zero_friction_importer_interactive_templates.v1';
const CLOUD_EVENT_SOURCE = '/api/v2/onboarding-importer';

const ALLOWED_PLATFORMS = new Set<ImportSourcePlatform>([
  'myfitnesspal',
  'cronometer',
  'loseit',
  'garmin',
  'strava',
  'apple_health',
  'csv_upload',
  'template_starter',
]);

const ALLOWED_STATUSES = new Set<OnboardingSessionStatus>([
  'not_started',
  'in_progress',
  'importing',
  'completed',
  'skipped',
  'failed',
]);

export interface F19OnboardingImporterRouterDeps {
  repository?: F19OnboardingImporterRepository;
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

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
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
  | { ok: true; input: CreateOnboardingSessionInput }
  | { ok: false; errors: string[] } {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors: string[] = [];

  const sessionName =
    typeof body.session_name === 'string' ? body.session_name.trim() : '';
  if (sessionName.length === 0 || sessionName.length > 128) {
    errors.push('session_name must be a non-empty string (max 128 chars).');
  }

  let sourcePlatform: ImportSourcePlatform = 'template_starter';
  if (body.source_platform !== undefined) {
    if (
      typeof body.source_platform !== 'string' ||
      !ALLOWED_PLATFORMS.has(body.source_platform as ImportSourcePlatform)
    ) {
      errors.push(
        'source_platform must be one of myfitnesspal, cronometer, loseit, garmin, strava, apple_health, csv_upload, template_starter.'
      );
    } else {
      sourcePlatform = body.source_platform as ImportSourcePlatform;
    }
  }

  let templateId: string | null = null;
  if (body.template_id !== undefined && body.template_id !== null) {
    if (
      typeof body.template_id !== 'string' ||
      body.template_id.trim().length === 0 ||
      body.template_id.trim().length > 128
    ) {
      errors.push(
        'template_id must be a non-empty string (max 128 chars) or null.'
      );
    } else {
      templateId = body.template_id.trim();
    }
  }

  const totalSteps = body.total_steps ?? 4;
  if (!isPositiveInt(totalSteps) || totalSteps > 50) {
    errors.push('total_steps must be an integer between 1 and 50.');
  }

  const currentStep = body.current_step ?? 1;
  if (
    !isPositiveInt(currentStep) ||
    (isPositiveInt(totalSteps) && currentStep > totalSteps)
  ) {
    errors.push('current_step must be an integer between 1 and total_steps.');
  }

  let completedSteps: string[] = [];
  if (body.completed_steps !== undefined) {
    if (!isStringArray(body.completed_steps)) {
      errors.push('completed_steps must be an array of non-empty strings.');
    } else {
      completedSteps = body.completed_steps.map((step) => step.trim());
    }
  }

  let status: OnboardingSessionStatus = 'in_progress';
  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as OnboardingSessionStatus)
    ) {
      errors.push(
        'status must be one of not_started, in_progress, importing, completed, skipped, failed.'
      );
    } else {
      status = body.status as OnboardingSessionStatus;
    }
  }

  const importedRecordsCount = body.imported_records_count ?? 0;
  if (!isNonNegativeInt(importedRecordsCount)) {
    errors.push('imported_records_count must be a non-negative integer.');
  }

  const failedRecordsCount = body.failed_records_count ?? 0;
  if (!isNonNegativeInt(failedRecordsCount)) {
    errors.push('failed_records_count must be a non-negative integer.');
  }

  let templateConfig: Record<string, unknown> = {};
  if (body.template_config !== undefined) {
    if (!isPlainObject(body.template_config)) {
      errors.push('template_config must be a JSON object when provided.');
    } else {
      templateConfig = body.template_config;
    }
  }

  let importSummary: Record<string, unknown> = {};
  if (body.import_summary !== undefined) {
    if (!isPlainObject(body.import_summary)) {
      errors.push('import_summary must be a JSON object when provided.');
    } else {
      importSummary = body.import_summary;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    input: {
      tenantId,
      sessionName,
      sourcePlatform,
      templateId,
      currentStep: currentStep as number,
      totalSteps: totalSteps as number,
      completedSteps,
      status,
      importedRecordsCount: importedRecordsCount as number,
      failedRecordsCount: failedRecordsCount as number,
      templateConfig,
      importSummary,
      idempotencyKey,
    },
  };
}

function validatePatchPayload(
  body: unknown,
  tenantId: string,
  id: string
):
  | { ok: true; input: UpdateOnboardingSessionInput }
  | { ok: false; errors: string[] } {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors: string[] = [];
  const expectedVersion = body.expected_version;
  if (!isPositiveInt(expectedVersion)) {
    errors.push('expected_version must be an integer >= 1.');
  }

  const input: UpdateOnboardingSessionInput = {
    tenantId,
    id,
    expectedVersion: isPositiveInt(expectedVersion) ? expectedVersion : 1,
  };

  let mutableFields = 0;

  if (body.template_id !== undefined) {
    if (body.template_id === null) {
      input.templateId = null;
      mutableFields += 1;
    } else if (
      typeof body.template_id !== 'string' ||
      body.template_id.trim().length === 0 ||
      body.template_id.trim().length > 128
    ) {
      errors.push(
        'template_id must be a non-empty string (max 128 chars) or null.'
      );
    } else {
      input.templateId = body.template_id.trim();
      mutableFields += 1;
    }
  }

  if (body.total_steps !== undefined) {
    if (!isPositiveInt(body.total_steps) || body.total_steps > 50) {
      errors.push('total_steps must be an integer between 1 and 50.');
    } else {
      input.totalSteps = body.total_steps;
      mutableFields += 1;
    }
  }

  if (body.current_step !== undefined) {
    if (
      !isPositiveInt(body.current_step) ||
      (input.totalSteps !== undefined && body.current_step > input.totalSteps)
    ) {
      errors.push(
        'current_step must be a positive integer within total_steps.'
      );
    } else {
      input.currentStep = body.current_step;
      mutableFields += 1;
    }
  }

  if (body.completed_steps !== undefined) {
    if (!isStringArray(body.completed_steps)) {
      errors.push('completed_steps must be an array of non-empty strings.');
    } else {
      input.completedSteps = body.completed_steps.map((step) => step.trim());
      mutableFields += 1;
    }
  }

  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as OnboardingSessionStatus)
    ) {
      errors.push(
        'status must be one of not_started, in_progress, importing, completed, skipped, failed.'
      );
    } else {
      input.status = body.status as OnboardingSessionStatus;
      mutableFields += 1;
    }
  }

  if (body.imported_records_count !== undefined) {
    if (!isNonNegativeInt(body.imported_records_count)) {
      errors.push('imported_records_count must be a non-negative integer.');
    } else {
      input.importedRecordsCount = body.imported_records_count;
      mutableFields += 1;
    }
  }

  if (body.failed_records_count !== undefined) {
    if (!isNonNegativeInt(body.failed_records_count)) {
      errors.push('failed_records_count must be a non-negative integer.');
    } else {
      input.failedRecordsCount = body.failed_records_count;
      mutableFields += 1;
    }
  }

  if (body.template_config !== undefined) {
    if (!isPlainObject(body.template_config)) {
      errors.push('template_config must be a JSON object when provided.');
    } else {
      input.templateConfig = body.template_config;
      mutableFields += 1;
    }
  }

  if (body.import_summary !== undefined) {
    if (!isPlainObject(body.import_summary)) {
      errors.push('import_summary must be a JSON object when provided.');
    } else {
      input.importSummary = body.import_summary;
      mutableFields += 1;
    }
  }

  if (mutableFields === 0) {
    errors.push('At least one updatable onboarding session field is required.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, input };
}

export function createF19OnboardingImporterRouter(
  deps?: F19OnboardingImporterRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ??
    new F19OnboardingImporterRepository(deps?.clientFactory);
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
        'Per-tenant rate limit exceeded for onboarding importer.'
      );
      return false;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant circuit breaker is open; onboarding importer temporarily degraded.',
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
        'Onboarding importer backend is degraded for this tenant.',
        { degraded: true }
      );
      return;
    }
    sendError(
      res,
      500,
      'INTERNAL_ERROR',
      'Failed to process onboarding importer request.'
    );
  };

  router.get('/healthz', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F19',
      service: 'zero-friction-importer-interactive-templates',
      routes: [
        '/api/v2/onboarding-importer',
        '/api/v2/rj_sparky_fitness/zero-friction-importer-interactive-templates',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/sessions',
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
    '/sessions/:id',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Session id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'Onboarding session not found.');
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
    '/sessions',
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
          'Onboarding session payload failed validation.',
          { details: validated.errors }
        );
        return;
      }

      try {
        const { record, replayed } = await repository.createOrReplaySession(
          validated.input
        );
        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `session/${record.id}`,
          {
            sessionId: record.id,
            tenantId: record.tenant_id,
            sessionName: record.session_name,
            sourcePlatform: record.source_platform,
            templateId: record.template_id,
            currentStep: record.current_step,
            totalSteps: record.total_steps,
            status: record.status,
            importedRecordsCount: record.imported_records_count,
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
    '/sessions/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Session id is required.');
        return;
      }

      const validated = validatePatchPayload(req.body, tenantId, id);
      if (!validated.ok) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Onboarding session update failed validation.',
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
            sendError(res, 404, 'NOT_FOUND', 'Onboarding session not found.');
            return;
          }
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Onboarding session version conflict; reload the latest version and retry.',
            { current_version: existing.version }
          );
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `session/${updated.id}`,
          {
            sessionId: updated.id,
            tenantId: updated.tenant_id,
            sessionName: updated.session_name,
            sourcePlatform: updated.source_platform,
            templateId: updated.template_id,
            currentStep: updated.current_step,
            totalSteps: updated.total_steps,
            status: updated.status,
            importedRecordsCount: updated.imported_records_count,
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
    '/sessions/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Session id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'Onboarding session not found.');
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
    '/sessions/:id/stream',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Session id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'Onboarding session not found.');
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `session/${record.id}`,
          {
            sessionId: record.id,
            tenantId: record.tenant_id,
            sessionName: record.session_name,
            sourcePlatform: record.source_platform,
            templateId: record.template_id,
            currentStep: record.current_step,
            totalSteps: record.total_steps,
            status: record.status,
            importedRecordsCount: record.imported_records_count,
            version: record.version,
          }
        );

        writeSseEvents(res, [
          { event: 'session.state', data: record },
          { event: 'session.cloudevent', data: event },
        ]);
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  return router;
}

export default createF19OnboardingImporterRouter();
