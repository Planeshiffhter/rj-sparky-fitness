import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type BillingPlanTier =
  'free' | 'starter' | 'pro' | 'team' | 'enterprise';

export type BillingCycle = 'monthly' | 'annual' | 'usage_only';

export type BillingEntitlementStatus =
  'active' | 'trialing' | 'past_due' | 'quota_exceeded' | 'canceled' | 'paused';

export interface BillingEntitlementRecord {
  id: string;
  tenant_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string | null;
  plan_tier: BillingPlanTier;
  meter_name: string;
  quota_limit: number;
  usage_consumed: number;
  unit_price_cents: number;
  currency: string;
  billing_cycle: BillingCycle;
  status: BillingEntitlementStatus;
  metadata: Record<string, unknown>;
  idempotency_key: string | null;
  request_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateBillingEntitlementInput {
  tenantId: string;
  stripeCustomerId: string;
  stripeSubscriptionId?: string | null;
  planTier?: BillingPlanTier;
  meterName: string;
  quotaLimit: number;
  usageConsumed?: number;
  unitPriceCents?: number;
  currency?: string;
  billingCycle?: BillingCycle;
  status?: BillingEntitlementStatus;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

export interface UpdateBillingEntitlementInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  stripeSubscriptionId?: string | null;
  planTier?: BillingPlanTier;
  quotaLimit?: number;
  usageConsumed?: number;
  usageIncrement?: number;
  unitPriceCents?: number;
  billingCycle?: BillingCycle;
  status?: BillingEntitlementStatus;
  metadata?: Record<string, unknown>;
}

export interface CreateOrReplayEntitlementResult {
  record: BillingEntitlementRecord;
  replayed: boolean;
}

export class IdempotencyConflictError extends Error {
  public readonly code = 'IDEMPOTENCY_CONFLICT';

  public constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

const VALID_PLAN_TIERS = new Set<BillingPlanTier>([
  'free',
  'starter',
  'pro',
  'team',
  'enterprise',
]);

const VALID_BILLING_CYCLES = new Set<BillingCycle>([
  'monthly',
  'annual',
  'usage_only',
]);

const VALID_STATUSES = new Set<BillingEntitlementStatus>([
  'active',
  'trialing',
  'past_due',
  'quota_exceeded',
  'canceled',
  'paused',
]);

const ENTITLEMENT_COLUMNS = `
  id,
  tenant_id,
  stripe_customer_id,
  stripe_subscription_id,
  plan_tier,
  meter_name,
  quota_limit,
  usage_consumed,
  unit_price_cents,
  currency,
  billing_cycle,
  status,
  metadata,
  idempotency_key,
  request_hash,
  version,
  created_at,
  updated_at,
  deleted_at
`;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function asNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asPlanTier(value: unknown): BillingPlanTier {
  if (
    typeof value === 'string' &&
    VALID_PLAN_TIERS.has(value as BillingPlanTier)
  ) {
    return value as BillingPlanTier;
  }
  return 'starter';
}

function asBillingCycle(value: unknown): BillingCycle {
  if (
    typeof value === 'string' &&
    VALID_BILLING_CYCLES.has(value as BillingCycle)
  ) {
    return value as BillingCycle;
  }
  return 'monthly';
}

function asStatus(value: unknown): BillingEntitlementStatus {
  if (
    typeof value === 'string' &&
    VALID_STATUSES.has(value as BillingEntitlementStatus)
  ) {
    return value as BillingEntitlementStatus;
  }
  return 'active';
}

function deriveQuotaStatus(
  usageConsumed: number,
  quotaLimit: number,
  requestedStatus: BillingEntitlementStatus
): BillingEntitlementStatus {
  if (usageConsumed > quotaLimit) {
    return 'quota_exceeded';
  }
  return requestedStatus;
}

function mapEntitlementRow(
  row: Record<string, unknown>
): BillingEntitlementRecord {
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    stripe_customer_id: asString(row.stripe_customer_id),
    stripe_subscription_id: asNullableString(row.stripe_subscription_id),
    plan_tier: asPlanTier(row.plan_tier),
    meter_name: asString(row.meter_name),
    quota_limit: asNumber(row.quota_limit, 0),
    usage_consumed: asNumber(row.usage_consumed, 0),
    unit_price_cents: asNumber(row.unit_price_cents, 0),
    currency: asString(row.currency, 'usd'),
    billing_cycle: asBillingCycle(row.billing_cycle),
    status: asStatus(row.status),
    metadata: asRecord(row.metadata),
    idempotency_key: asNullableString(row.idempotency_key),
    request_hash: asString(row.request_hash),
    version: asNumber(row.version, 1),
    created_at: asIsoString(row.created_at),
    updated_at: asIsoString(row.updated_at),
    deleted_at: asNullableIsoString(row.deleted_at),
  };
}

export class F20BillingMeteringRepository {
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

  public async createOrReplayEntitlement(
    input: CreateBillingEntitlementInput
  ): Promise<CreateOrReplayEntitlementResult> {
    const stripeSubscriptionId =
      input.stripeSubscriptionId && input.stripeSubscriptionId.trim().length > 0
        ? input.stripeSubscriptionId.trim()
        : null;
    const planTier: BillingPlanTier = input.planTier ?? 'starter';
    const quotaLimit = input.quotaLimit;
    const usageConsumed = input.usageConsumed ?? 0;
    const unitPriceCents = input.unitPriceCents ?? 0;
    const currency = (input.currency?.trim() || 'usd').toLowerCase();
    const billingCycle: BillingCycle = input.billingCycle ?? 'monthly';
    const derivedStatus = deriveQuotaStatus(
      usageConsumed,
      quotaLimit,
      input.status ?? 'active'
    );
    const metadata = input.metadata ?? {};
    const normalizedIdempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const requestHash = computeSha256Hex({
      tenantId: input.tenantId,
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId,
      planTier,
      meterName: input.meterName,
      quotaLimit,
      usageConsumed,
      unitPriceCents,
      currency,
      billingCycle,
      status: derivedStatus,
      metadata,
    });

    return this.withClient(input.tenantId, async (client) => {
      if (normalizedIdempotencyKey) {
        const existingResult = await client.query(
          `
            SELECT ${ENTITLEMENT_COLUMNS}
            FROM public.r14_f20_billing_entitlements
            WHERE tenant_id = $1
              AND idempotency_key = $2
              AND deleted_at IS NULL
            LIMIT 1
          `,
          [input.tenantId, normalizedIdempotencyKey]
        );
        const existingRow = existingResult.rows[0];
        if (existingRow) {
          const existingRecord = mapEntitlementRow(existingRow);
          if (
            existingRecord.request_hash &&
            existingRecord.request_hash !== requestHash
          ) {
            throw new IdempotencyConflictError(
              'Idempotency-Key already used with a different billing entitlement payload.'
            );
          }
          return { record: existingRecord, replayed: true };
        }
      }

      const id = randomUUID();
      const insertedResult = await client.query(
        `
          INSERT INTO public.r14_f20_billing_entitlements (
            id,
            tenant_id,
            stripe_customer_id,
            stripe_subscription_id,
            plan_tier,
            meter_name,
            quota_limit,
            usage_consumed,
            unit_price_cents,
            currency,
            billing_cycle,
            status,
            metadata,
            idempotency_key,
            request_hash,
            version,
            created_at,
            updated_at,
            deleted_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
            $11, $12, $13::jsonb, $14, $15, 1, NOW(), NOW(), NULL
          )
          RETURNING ${ENTITLEMENT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.stripeCustomerId,
          stripeSubscriptionId,
          planTier,
          input.meterName,
          quotaLimit,
          usageConsumed,
          unitPriceCents,
          currency,
          billingCycle,
          derivedStatus,
          JSON.stringify(metadata),
          normalizedIdempotencyKey,
          requestHash,
        ]
      );

      const insertedRow = insertedResult.rows[0];
      if (!insertedRow) {
        throw new Error('Failed to persist billing entitlement.');
      }
      return { record: mapEntitlementRow(insertedRow), replayed: false };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<BillingEntitlementRecord[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${ENTITLEMENT_COLUMNS}
          FROM public.r14_f20_billing_entitlements
          WHERE tenant_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return result.rows.map(mapEntitlementRow);
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<BillingEntitlementRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${ENTITLEMENT_COLUMNS}
          FROM public.r14_f20_billing_entitlements
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [tenantId, id]
      );
      const row = result.rows[0];
      return row ? mapEntitlementRow(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateBillingEntitlementInput
  ): Promise<BillingEntitlementRecord | null> {
    return this.withClient(input.tenantId, async (client) => {
      const currentResult = await client.query(
        `
          SELECT ${ENTITLEMENT_COLUMNS}
          FROM public.r14_f20_billing_entitlements
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [input.tenantId, input.id, input.expectedVersion]
      );
      const currentRow = currentResult.rows[0];
      if (!currentRow) {
        return null;
      }

      const current = mapEntitlementRow(currentRow);
      const nextQuotaLimit = input.quotaLimit ?? current.quota_limit;
      const nextUsageConsumed =
        input.usageConsumed !== undefined
          ? input.usageConsumed
          : input.usageIncrement !== undefined
            ? current.usage_consumed + input.usageIncrement
            : current.usage_consumed;

      const baseStatus: BillingEntitlementStatus =
        input.status !== undefined
          ? input.status
          : current.status === 'quota_exceeded' &&
              nextUsageConsumed <= nextQuotaLimit
            ? 'active'
            : current.status;
      const effectiveStatus = deriveQuotaStatus(
        nextUsageConsumed,
        nextQuotaLimit,
        baseStatus
      );

      const assignments: string[] = [];
      const params: unknown[] = [
        input.tenantId,
        input.id,
        input.expectedVersion,
      ];
      let idx = 4;

      if (input.stripeSubscriptionId !== undefined) {
        assignments.push(`stripe_subscription_id = $${idx}`);
        params.push(input.stripeSubscriptionId);
        idx += 1;
      }
      if (input.planTier !== undefined) {
        assignments.push(`plan_tier = $${idx}`);
        params.push(input.planTier);
        idx += 1;
      }
      if (input.quotaLimit !== undefined) {
        assignments.push(`quota_limit = $${idx}`);
        params.push(nextQuotaLimit);
        idx += 1;
      }
      if (
        input.usageConsumed !== undefined ||
        input.usageIncrement !== undefined
      ) {
        assignments.push(`usage_consumed = $${idx}`);
        params.push(nextUsageConsumed);
        idx += 1;
      }
      if (input.unitPriceCents !== undefined) {
        assignments.push(`unit_price_cents = $${idx}`);
        params.push(input.unitPriceCents);
        idx += 1;
      }
      if (input.billingCycle !== undefined) {
        assignments.push(`billing_cycle = $${idx}`);
        params.push(input.billingCycle);
        idx += 1;
      }
      if (input.status !== undefined || effectiveStatus !== current.status) {
        assignments.push(`status = $${idx}`);
        params.push(effectiveStatus);
        idx += 1;
      }
      if (input.metadata !== undefined) {
        assignments.push(`metadata = $${idx}::jsonb`);
        params.push(JSON.stringify(input.metadata));
      }

      if (assignments.length === 0) {
        return null;
      }

      assignments.push('version = version + 1');
      assignments.push('updated_at = NOW()');

      const result = await client.query(
        `
          UPDATE public.r14_f20_billing_entitlements
          SET ${assignments.join(', ')}
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          RETURNING ${ENTITLEMENT_COLUMNS}
        `,
        params
      );
      const row = result.rows[0];
      return row ? mapEntitlementRow(row) : null;
    });
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          UPDATE public.r14_f20_billing_entitlements
          SET deleted_at = NOW(),
              updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          RETURNING id
        `,
        [tenantId, id]
      );
      return result.rows.length > 0;
    });
  }
}
