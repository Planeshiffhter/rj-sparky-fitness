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
  F20BillingMeteringRepository,
  IdempotencyConflictError,
  type BillingCycle,
  type BillingEntitlementStatus,
  type BillingPlanTier,
  type CreateBillingEntitlementInput,
  type UpdateBillingEntitlementInput,
} from '../../billing/metering/f20BillingMeteringRepository.js';

const CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.stripe_usage_metering_self_serve_billing.v1';
const CLOUD_EVENT_SOURCE = '/api/v2/billing-metering';

const ALLOWED_PLAN_TIERS = new Set<BillingPlanTier>([
  'free',
  'starter',
  'pro',
  'team',
  'enterprise',
]);

const ALLOWED_BILLING_CYCLES = new Set<BillingCycle>([
  'monthly',
  'annual',
  'usage_only',
]);

const ALLOWED_STATUSES = new Set<BillingEntitlementStatus>([
  'active',
  'trialing',
  'past_due',
  'quota_exceeded',
  'canceled',
  'paused',
]);

export interface F20BillingMeteringRouterDeps {
  repository?: F20BillingMeteringRepository;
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
  | { ok: true; input: CreateBillingEntitlementInput }
  | { ok: false; errors: string[] } {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Request body must be a JSON object.'] };
  }

  const errors: string[] = [];

  const stripeCustomerId =
    typeof body.stripe_customer_id === 'string'
      ? body.stripe_customer_id.trim()
      : '';
  if (stripeCustomerId.length < 3 || stripeCustomerId.length > 128) {
    errors.push(
      'stripe_customer_id must be a string between 3 and 128 characters.'
    );
  }

  let stripeSubscriptionId: string | null = null;
  if (
    body.stripe_subscription_id !== undefined &&
    body.stripe_subscription_id !== null
  ) {
    if (
      typeof body.stripe_subscription_id !== 'string' ||
      body.stripe_subscription_id.trim().length < 3 ||
      body.stripe_subscription_id.trim().length > 128
    ) {
      errors.push(
        'stripe_subscription_id must be a string between 3 and 128 characters when provided.'
      );
    } else {
      stripeSubscriptionId = body.stripe_subscription_id.trim();
    }
  }

  const meterName =
    typeof body.meter_name === 'string' ? body.meter_name.trim() : '';
  if (meterName.length === 0 || meterName.length > 128) {
    errors.push('meter_name must be a non-empty string (max 128 chars).');
  }

  let planTier: BillingPlanTier = 'starter';
  if (body.plan_tier !== undefined) {
    if (
      typeof body.plan_tier !== 'string' ||
      !ALLOWED_PLAN_TIERS.has(body.plan_tier as BillingPlanTier)
    ) {
      errors.push(
        'plan_tier must be one of free, starter, pro, team, enterprise.'
      );
    } else {
      planTier = body.plan_tier as BillingPlanTier;
    }
  }

  if (!isNonNegativeFinite(body.quota_limit)) {
    errors.push('quota_limit must be a non-negative finite number.');
  }

  const usageConsumed = body.usage_consumed ?? 0;
  if (!isNonNegativeFinite(usageConsumed)) {
    errors.push('usage_consumed must be a non-negative finite number.');
  }

  const unitPriceCents = body.unit_price_cents ?? 0;
  if (!isNonNegativeInt(unitPriceCents)) {
    errors.push('unit_price_cents must be a non-negative integer.');
  }

  let currency = 'usd';
  if (body.currency !== undefined) {
    if (
      typeof body.currency !== 'string' ||
      !/^[a-zA-Z]{3}$/.test(body.currency.trim())
    ) {
      errors.push('currency must be a 3-letter ISO currency code.');
    } else {
      currency = body.currency.trim().toLowerCase();
    }
  }

  let billingCycle: BillingCycle = 'monthly';
  if (body.billing_cycle !== undefined) {
    if (
      typeof body.billing_cycle !== 'string' ||
      !ALLOWED_BILLING_CYCLES.has(body.billing_cycle as BillingCycle)
    ) {
      errors.push('billing_cycle must be one of monthly, annual, usage_only.');
    } else {
      billingCycle = body.billing_cycle as BillingCycle;
    }
  }

  let status: BillingEntitlementStatus = 'active';
  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as BillingEntitlementStatus)
    ) {
      errors.push(
        'status must be one of active, trialing, past_due, quota_exceeded, canceled, paused.'
      );
    } else {
      status = body.status as BillingEntitlementStatus;
    }
  }

  let metadata: Record<string, unknown> = {};
  if (body.metadata !== undefined) {
    if (!isPlainObject(body.metadata)) {
      errors.push('metadata must be a JSON object when provided.');
    } else {
      metadata = body.metadata;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const quotaLimitVal = body.quota_limit as number;
  const usageConsumedVal = usageConsumed as number;
  const derivedStatus: BillingEntitlementStatus =
    usageConsumedVal > quotaLimitVal ? 'quota_exceeded' : status;

  return {
    ok: true,
    input: {
      tenantId,
      stripeCustomerId,
      stripeSubscriptionId,
      planTier,
      meterName,
      quotaLimit: quotaLimitVal,
      usageConsumed: usageConsumedVal,
      unitPriceCents: unitPriceCents as number,
      currency,
      billingCycle,
      status: derivedStatus,
      metadata,
      idempotencyKey,
    },
  };
}

function validatePatchPayload(
  body: unknown,
  tenantId: string,
  id: string
):
  | { ok: true; input: UpdateBillingEntitlementInput }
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

  const input: UpdateBillingEntitlementInput = {
    tenantId,
    id,
    expectedVersion: typeof expectedVersion === 'number' ? expectedVersion : 1,
  };

  let mutableFields = 0;

  if (body.usage_increment !== undefined && body.usage_consumed !== undefined) {
    errors.push('Specify either usage_increment or usage_consumed, not both.');
  }

  if (body.stripe_subscription_id !== undefined) {
    if (body.stripe_subscription_id === null) {
      input.stripeSubscriptionId = null;
      mutableFields += 1;
    } else if (
      typeof body.stripe_subscription_id !== 'string' ||
      body.stripe_subscription_id.trim().length < 3 ||
      body.stripe_subscription_id.trim().length > 128
    ) {
      errors.push(
        'stripe_subscription_id must be null or a string between 3 and 128 characters.'
      );
    } else {
      input.stripeSubscriptionId = body.stripe_subscription_id.trim();
      mutableFields += 1;
    }
  }

  if (body.plan_tier !== undefined) {
    if (
      typeof body.plan_tier !== 'string' ||
      !ALLOWED_PLAN_TIERS.has(body.plan_tier as BillingPlanTier)
    ) {
      errors.push(
        'plan_tier must be one of free, starter, pro, team, enterprise.'
      );
    } else {
      input.planTier = body.plan_tier as BillingPlanTier;
      mutableFields += 1;
    }
  }

  if (body.quota_limit !== undefined) {
    if (!isNonNegativeFinite(body.quota_limit)) {
      errors.push('quota_limit must be a non-negative finite number.');
    } else {
      input.quotaLimit = body.quota_limit;
      mutableFields += 1;
    }
  }

  if (body.usage_consumed !== undefined) {
    if (!isNonNegativeFinite(body.usage_consumed)) {
      errors.push('usage_consumed must be a non-negative finite number.');
    } else {
      input.usageConsumed = body.usage_consumed;
      mutableFields += 1;
    }
  }

  if (body.usage_increment !== undefined) {
    if (
      typeof body.usage_increment !== 'number' ||
      !Number.isFinite(body.usage_increment) ||
      body.usage_increment <= 0
    ) {
      errors.push('usage_increment must be a positive finite number.');
    } else {
      input.usageIncrement = body.usage_increment;
      mutableFields += 1;
    }
  }

  if (body.unit_price_cents !== undefined) {
    if (!isNonNegativeInt(body.unit_price_cents)) {
      errors.push('unit_price_cents must be a non-negative integer.');
    } else {
      input.unitPriceCents = body.unit_price_cents;
      mutableFields += 1;
    }
  }

  if (body.billing_cycle !== undefined) {
    if (
      typeof body.billing_cycle !== 'string' ||
      !ALLOWED_BILLING_CYCLES.has(body.billing_cycle as BillingCycle)
    ) {
      errors.push('billing_cycle must be one of monthly, annual, usage_only.');
    } else {
      input.billingCycle = body.billing_cycle as BillingCycle;
      mutableFields += 1;
    }
  }

  if (body.status !== undefined) {
    if (
      typeof body.status !== 'string' ||
      !ALLOWED_STATUSES.has(body.status as BillingEntitlementStatus)
    ) {
      errors.push(
        'status must be one of active, trialing, past_due, quota_exceeded, canceled, paused.'
      );
    } else {
      input.status = body.status as BillingEntitlementStatus;
      mutableFields += 1;
    }
  }

  if (body.metadata !== undefined) {
    if (!isPlainObject(body.metadata)) {
      errors.push('metadata must be a JSON object when provided.');
    } else {
      input.metadata = body.metadata;
      mutableFields += 1;
    }
  }

  if (mutableFields === 0) {
    errors.push('At least one updatable entitlement field is required.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, input };
}

export function createF20BillingMeteringRouter(
  deps?: F20BillingMeteringRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ?? new F20BillingMeteringRepository(deps?.clientFactory);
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
        'Per-tenant rate limit exceeded for billing metering.'
      );
      return false;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant circuit breaker is open; billing metering backend temporarily degraded.',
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
        'Billing metering backend is degraded for this tenant.',
        { degraded: true }
      );
      return;
    }
    sendError(
      res,
      500,
      'INTERNAL_ERROR',
      'Failed to process billing metering request.'
    );
  };

  router.get('/healthz', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F20',
      service: 'stripe-usage-metering-self-serve-billing',
      routes: [
        '/api/v2/billing-metering',
        '/api/v2/rj_sparky_fitness/stripe-usage-metering-self-serve-billing',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/entitlements',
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
    '/entitlements/:id',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Entitlement id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'Billing entitlement not found.');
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
    '/entitlements',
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
          'Billing entitlement payload failed validation.',
          { details: validated.errors }
        );
        return;
      }

      try {
        const { record, replayed } = await repository.createOrReplayEntitlement(
          validated.input
        );
        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `entitlement/${record.id}`,
          {
            entitlementId: record.id,
            tenantId: record.tenant_id,
            stripeCustomerId: record.stripe_customer_id,
            planTier: record.plan_tier,
            meterName: record.meter_name,
            quotaLimit: record.quota_limit,
            usageConsumed: record.usage_consumed,
            status: record.status,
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
    '/entitlements/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Entitlement id is required.');
        return;
      }

      const validated = validatePatchPayload(req.body, tenantId, id);
      if (!validated.ok) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Billing entitlement update failed validation.',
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
            sendError(res, 404, 'NOT_FOUND', 'Billing entitlement not found.');
            return;
          }
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Entitlement version conflict; reload the latest version and retry.',
            { current_version: existing.version }
          );
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `entitlement/${updated.id}`,
          {
            entitlementId: updated.id,
            tenantId: updated.tenant_id,
            stripeCustomerId: updated.stripe_customer_id,
            planTier: updated.plan_tier,
            meterName: updated.meter_name,
            quotaLimit: updated.quota_limit,
            usageConsumed: updated.usage_consumed,
            status: updated.status,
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
    '/entitlements/:id',
    writeGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Entitlement id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'Billing entitlement not found.');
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
    '/entitlements/:id/stream',
    readGuard,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      if (!enforceTenantResilience(tenantId, res)) {
        return;
      }

      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Entitlement id is required.');
        return;
      }

      try {
        const record = await repository.getById(tenantId, id);
        if (!record) {
          sendError(res, 404, 'NOT_FOUND', 'Billing entitlement not found.');
          return;
        }

        const event = buildCloudEvent(
          CLOUD_EVENT_TYPE,
          CLOUD_EVENT_SOURCE,
          `entitlement/${record.id}`,
          {
            entitlementId: record.id,
            tenantId: record.tenant_id,
            stripeCustomerId: record.stripe_customer_id,
            planTier: record.plan_tier,
            meterName: record.meter_name,
            quotaLimit: record.quota_limit,
            usageConsumed: record.usage_consumed,
            status: record.status,
            version: record.version,
          }
        );

        writeSseEvents(res, [
          { event: 'entitlement.state', data: record },
          { event: 'entitlement.cloudevent', data: event },
        ]);
      } catch {
        handleBackendFailure(tenantId, res);
      }
    }
  );

  return router;
}

export default createF20BillingMeteringRouter();
