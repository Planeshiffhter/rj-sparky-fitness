import { F01NutritionRepository } from '../core/ai/f01NutritionRepository.js';
import {
  databaseSuite,
  useFeatureTenants,
  featureGuards,
  setCapacity,
  tenantA as TENANT_A,
  tenantB as TENANT_B,
  persistedCount,
} from './helpers/featurePostgres.js';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it } from 'vitest';
import { sha256Hex, type AuthDbExecutor } from '../middleware/prodAuthGuard.js';
import { createF01NutritionLoggerRouter } from '../routes/v2/f01NutritionLoggerRoutes.js';

const API_KEY_A = 'sf_f01_prod_key_member_a';
const API_KEY_RO = 'sf_f01_prod_key_readonly_a';
const SIGNING_SECRET = 'sparky-fitness-f01-test-signing-secret-2026';

function buildTestApp() {
  const authDbExecutor: AuthDbExecutor = {
    async query(_sql, params) {
      const h = params?.[0];
      if (h === sha256Hex(API_KEY_A)) {
        return {
          rows: [
            {
              id: 'k-a',
              reference_id: TENANT_A,
              permissions: JSON.stringify({ roles: ['member'] }),
              enabled: true,
              expires_at: null,
            },
          ],
        };
      }
      if (h === sha256Hex(API_KEY_RO)) {
        return {
          rows: [
            {
              id: 'k-ro',
              reference_id: TENANT_A,
              permissions: JSON.stringify({ readOnly: true }),
              enabled: true,
              expires_at: null,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    [
      '/api/v2/nutrition-logger',
      '/api/v2/rj_sparky_fitness/ai-macro-barcode-nutrition-logger',
    ],
    ...featureGuards('f01', SIGNING_SECRET, authDbExecutor),
    createF01NutritionLoggerRouter({
      signingSecret: SIGNING_SECRET,
      authDbExecutor,
    })
  );
  return { app };
}
databaseSuite('R14-F01 AI Macro & Barcode Nutrition Logger', () => {
  useFeatureTenants();
  it('returns one creation, a matching concurrent replay and a conflict on a changed request', async () => {
    const { app } = buildTestApp();
    const data = {
      meal_name: 'Lunch',
      calories: 70,
      protein_g: 5,
      carbs_g: 8,
      fat_g: 2,
    };
    const send = (input: typeof data) =>
      request(app)
        .post('/api/v2/nutrition-logger/logs')
        .set('x-api-key', API_KEY_A)
        .set('Idempotency-Key', 'race')
        .send(input);
    const [a, b] = await Promise.all([send(data), send(data)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.data.id).toBe(b.body.data.id);
    expect((await send({ ...data, calories: 88 })).status).toBe(409);
  });
  it('rolls back the nutrition log if the ledger rejects its entry', async () => {
    const repo = new F01NutritionRepository();
    const key = 'failed-ledger';
    await expect(
      repo.createLogWithLedger({
        tenantId: TENANT_A,
        idempotencyKey: key,
        mealName: 'Meal',
        barcode: null,
        calories: 100,
        proteinG: 1,
        carbsG: 2,
        fatG: 3,
        tokensConsumed: -1,
        payloadJson: {},
        auditChecksum: 'a'.repeat(64),
      })
    ).rejects.toMatchObject({ code: '23514' });
    expect(await repo.listLogs(TENANT_A)).toEqual([]);
    expect(await persistedCount('r14_f01_usage_ledger')).toBe(0);
  });
  it('enforces 401 on missing/spoofed headers and 403 on read-only key or tenant mismatch', async () => {
    const { app } = buildTestApp();
    const unauth = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .send({
        meal_name: 'Oats',
        calories: 350,
        protein_g: 14,
        carbs_g: 55,
        fat_g: 7,
      });
    expect(unauth.status).toBe(401);

    const ro = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_RO)
      .send({
        meal_name: 'Oats',
        calories: 350,
        protein_g: 14,
        carbs_g: 55,
        fat_g: 7,
      });
    expect(ro.status).toBe(403);

    const mismatch = await request(app)
      .get('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .set('x-tenant-id', TENANT_B);
    expect(mismatch.status).toBe(403);
  });

  it('validates Zod input (400), persists via live SQL with Idempotency-Key dedup, optimistic locking (409), and immutable ledger on DELETE', async () => {
    const { app } = buildTestApp();

    const bad = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .send({ meal_name: '', calories: -10 });
    expect(bad.status).toBe(400);

    const createRes = await request(app)
      .post('/api/v2/rj_sparky_fitness/ai-macro-barcode-nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'meal-idem-1')
      .send({
        barcode: '0123456789012',
        meal_name: 'Greek Yogurt Bowl',
        calories: 420,
        protein_g: 32,
        carbs_g: 44,
        fat_g: 12,
        tokens_consumed: 25,
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.audit_checksum).toHaveLength(64);
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    const logId = createRes.body.data.id as string;

    // Idempotent replay does NOT double-insert or double-charge ledger
    const replay = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'meal-idem-1')
      .send({
        barcode: '0123456789012',
        tokens_consumed: 25,
        meal_name: 'Greek Yogurt Bowl',
        calories: 420,
        protein_g: 32,
        carbs_g: 44,
        fat_g: 12,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(await persistedCount('r14_f01_usage_ledger')).toBe(1);

    // Optimistic locking 409 on stale version, 200 on matching version
    const stale = await request(app)
      .patch(`/api/v2/nutrition-logger/logs/${logId}`)
      .set('x-api-key', API_KEY_A)
      .send({ expected_version: 99, calories: 450 });
    expect(stale.status).toBe(409);

    const okUpdate = await request(app)
      .patch(`/api/v2/nutrition-logger/logs/${logId}`)
      .set('x-api-key', API_KEY_A)
      .send({ expected_version: 1, calories: 450 });
    expect(okUpdate.status).toBe(200);
    expect(okUpdate.body.data.version).toBe(2);

    // Soft-delete preserves immutable usage ledger (25 tokens NOT refunded)
    const del = await request(app)
      .delete(`/api/v2/nutrition-logger/logs/${logId}`)
      .set('x-api-key', API_KEY_A);
    expect(del.status).toBe(200);
    expect(del.body.immutable_usage_tokens).toBe(25);

    const afterDel = await request(app)
      .get(`/api/v2/nutrition-logger/logs/${logId}`)
      .set('x-api-key', API_KEY_A);
    expect(afterDel.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting and serves SSE progress stream', async () => {
    const { app } = buildTestApp();
    const first = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'rl-1')
      .send({
        meal_name: 'Shake',
        calories: 200,
        protein_g: 30,
        carbs_g: 10,
        fat_g: 3,
      });
    expect(first.status).toBe(201);

    await setCapacity('f01', 0);
    const second = await request(app)
      .post('/api/v2/nutrition-logger/logs')
      .set('x-api-key', API_KEY_A)
      .set('Idempotency-Key', 'rl-2')
      .send({
        meal_name: 'Shake 2',
        calories: 200,
        protein_g: 30,
        carbs_g: 10,
        fat_g: 3,
      });
    expect(second.status).toBe(429);

    await setCapacity('f01', 1);
    const sse = await request(app)
      .get('/api/v2/nutrition-logger/stream')
      .set('x-api-key', API_KEY_A);
    expect(sse.status).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    expect(sse.text).toContain('event: progress');
  });
});
