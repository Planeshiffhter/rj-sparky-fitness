import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe } from 'vitest';
import { getRawOwnerPool } from '../../db/poolManager.js';
import {
  createProdAuthGuard,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import { admitFeature } from '../../core/prod/tenantAdmission.js';

// The migration job provides both roles. The ordinary server job runs without a DB.
export const databaseSuite = describe.runIf(
  Boolean(
    process.env.SPARKY_FITNESS_APP_DB_USER && process.env.SPARKY_FITNESS_DB_HOST
  )
);
export const tenantA = randomUUID();
export const tenantB = randomUUID();

export function useFeatureTenants() {
  beforeEach(async () => {
    await getRawOwnerPool().query(
      'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true),($3,$4,true)',
      [tenantA, tenantA + '@example.test', tenantB, tenantB + '@example.test']
    );
  });
  afterEach(async () => {
    await getRawOwnerPool().query(
      'DELETE FROM public."user" WHERE id IN ($1,$2) AND email = id::text || $3',
      [tenantA, tenantB, '@example.test']
    );
  });
}

export function featureGuards(
  feature: string,
  signingSecret: string,
  dbExecutor?: AuthDbExecutor
) {
  return [
    createProdAuthGuard({
      feature,
      signingSecret,
      dbExecutor,
      requiredRoles: ['viewer'],
    }),
    admitFeature(feature),
  ];
}

// Freeze automatic refill far enough ahead that the test is independent of CPU speed.
export async function setCapacity(
  feature: string,
  tokens: number,
  tenant = tenantA,
  degraded = false
) {
  const result = await getRawOwnerPool().query(
    `UPDATE public.r14_runtime_limits SET tokens=$3, degraded=$4,
      last_refill=clock_timestamp() + interval '1 hour' WHERE tenant_id=$1 AND feature=$2`,
    [tenant, feature, tokens, degraded]
  );
  if (result.rowCount !== 1)
    throw new Error('Feature did not reserve capacity');
}

export async function persistedCount(
  table:
    | 'r14_f01_usage_ledger'
    | 'r14_f02_workout_plans'
    | 'r14_f02_plan_exercises'
    | 'r14_f03_wearable_sync_jobs'
    | 'r14_f05_coach_client_portals'
    | 'r14_f05_portal_policies'
) {
  const result: { rows: { total: number }[] } = await getRawOwnerPool().query(
    `SELECT count(*)::int AS total FROM public.${table} WHERE tenant_id=$1`,
    [tenantA]
  );
  return result.rows[0]?.total;
}
