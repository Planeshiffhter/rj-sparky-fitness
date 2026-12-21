import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import { getClient } from '../../db/poolManager.js';
import { log } from '../../config/logging.js';
import type { AuthenticatedProdRequest } from '../../middleware/prodAuthGuard.js';

interface Admission {
  tenant: string;
  feature: string;
  actor: string;
  consumed: boolean;
  failed: boolean;
  degraded: boolean;
  override?: boolean;
  failures: number;
}

// Only the current request is held in memory. Both URL aliases reserve from
// the same Postgres row. No transaction or pooled connection spans a handler.
const current = new AsyncLocalStorage<Admission>();

export async function reserve(
  tenant: string,
  actor: string,
  feature: string,
  capacity: number
) {
  const db = await getClient(tenant, actor);
  try {
    const result: { rows: { degraded: boolean; failures: number }[] } =
      await db.query(
        `
      INSERT INTO public.r14_runtime_limits AS r (tenant_id,feature,tokens)
      VALUES ($1,$2,$3::float8 - 1)
      ON CONFLICT (tenant_id,feature) DO UPDATE
      SET tokens = LEAST($3::float8, r.tokens + GREATEST(0, EXTRACT(EPOCH FROM (excluded.last_refill - r.last_refill))) * 10) - 1,
          last_refill = GREATEST(r.last_refill,excluded.last_refill)
      WHERE r.tokens + GREATEST(0, EXTRACT(EPOCH FROM (excluded.last_refill - r.last_refill))) * 10 >= 1
      RETURNING degraded, (SELECT count(*)::int FROM unnest(r.failures) AS stamp
                         WHERE stamp > clock_timestamp() - interval '30 seconds') AS failures
    `,
        [tenant, feature, capacity]
      );
    return result.rows[0];
  } finally {
    db.release();
  }
}

export async function persistOutcome(
  tenant: string,
  actor: string,
  feature: string,
  failed: boolean,
  override?: boolean
) {
  if (!failed && override === undefined) return;
  const db = await getClient(tenant, actor);
  try {
    const result = await db.query(
      `
      UPDATE public.r14_runtime_limits AS r
      SET degraded=COALESCE($4::boolean,r.degraded),
          failures=CASE WHEN $3::boolean THEN
            ARRAY(SELECT stamp FROM unnest(r.failures) AS stamp
                  WHERE stamp > clock_timestamp() - interval '30 seconds'
                  ORDER BY stamp DESC LIMIT 4) || ARRAY[clock_timestamp()]
            ELSE r.failures END
      WHERE tenant_id=$1 AND feature=$2
    `,
      [tenant, feature, failed, override ?? null]
    );
    if (result.rowCount !== 1) throw new Error('Missing tenant admission');
  } finally {
    db.release();
  }
}

export function admitFeature(feature: string): RequestHandler {
  const capacity =
    Number(feature.slice(1)) >= 21 || ['f06', 'f11', 'f16'].includes(feature)
      ? 120
      : 30;
  return async (req: AuthenticatedProdRequest, res, next) => {
    const p = req.prodPrincipal;
    if (!p) {
      res.sendStatus(401);
      return;
    }
    const { tenantId: tenant, actorId: actor } = p;
    try {
      const row = await reserve(tenant, actor, feature, capacity);
      if (!row) {
        res
          .set('Retry-After', '1')
          .status(429)
          .json({
            error: { code: 'RATE_LIMITED', message: 'Request limit reached.' },
          });
        return;
      }
      if (row.failures >= 5 && req.path !== '/healthz') {
        res
          .set('Retry-After', '30')
          .status(503)
          .json({
            error: {
              code: 'CIRCUIT_OPEN',
              message: 'Temporarily unavailable.',
            },
          });
        return;
      }
      const state: Admission = {
        ...row,
        tenant,
        actor,
        feature,
        consumed: false,
        failed: false,
      };
      const save = () => {
        res.off('finish', save);
        res.off('close', save);
        const failed = state.failed || res.statusCode >= 500;
        if (failed || state.override !== undefined) {
          void persistOutcome(
            tenant,
            actor,
            feature,
            failed,
            state.override
          ).catch((error: unknown) => {
            log('error', 'Unable to persist feature availability', error);
          });
        }
      };
      res.once('finish', save);
      res.once('close', save);
      current.run(state, next);
    } catch (error) {
      log('error', 'Unable to reserve feature capacity', error);
      res
        .set('Retry-After', '5')
        .status(503)
        .json({
          error: {
            code: 'ADMISSION_UNAVAILABLE',
            message: 'Temporarily unavailable.',
          },
        });
    }
  };
}

function admission(tenant: string) {
  const state = current.getStore();
  if (!state || state.tenant !== tenant)
    throw new Error('Missing verified tenant admission');
  return state;
}

// Existing feature handlers call these synchronous methods. Admission happens
// before dispatch, including for stream routes that omit consumeRateToken.
export class TenantResilienceController {
  constructor(options?: {
    maxTokens?: number;
    refillPerSec?: number;
    failureThreshold?: number;
    windowMs?: number;
  }) {
    if (
      options &&
      ((options.maxTokens !== undefined &&
        ![30, 120].includes(options.maxTokens)) ||
        (options.refillPerSec ?? 10) !== 10 ||
        (options.failureThreshold ?? 5) !== 5 ||
        (options.windowMs ?? 30000) !== 30000)
    ) {
      throw new RangeError('Configure admission limits on the feature mount');
    }
  }
  consumeRateToken(tenant: string): boolean {
    const state = admission(tenant);
    if (state.consumed) return false;
    state.consumed = true;
    return true;
  }
  isCircuitOpen(tenant: string): boolean {
    return admission(tenant).failures >= 5;
  }
  isTenantDegraded(tenant: string): boolean {
    const state = admission(tenant);
    return state.degraded || this.isCircuitOpen(tenant);
  }
  setTenantDegraded(tenant: string, degraded: boolean): void {
    const state = admission(tenant);
    if (state.degraded !== degraded) {
      state.degraded = degraded;
      state.override = degraded;
    }
  }
  recordFailure(tenant: string): boolean {
    const state = admission(tenant);
    if (!state.failed) state.failures++;
    state.failed = true;
    return this.isCircuitOpen(tenant);
  }
}
