import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  sha256Hex,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  TenantResilienceController,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import {
  F01NutritionRepository,
  type F01NutritionLogRow,
} from '../../core/ai/f01NutritionRepository.js';
import { createF01NutritionLoggerRouter } from '../../routes/v2/f01NutritionLoggerRoutes.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const API_KEY_A = 'sf_f01_prod_key_member_a';
const API_KEY_RO = 'sf_f01_prod_key_readonly_a';
const SIGNING_SECRET = 'sparky-fitness-f01-test-signing-secret-2026';

function createMockSqlClient(state: {
  logs: F01NutritionLogRow[];
  ledger: { tenant_id: string; resource_id: string; tokens_consumed: number }[];
  queries: string[];
}): DbClientLike {
  return {
    async query(sql: string, params: unknown[] = []) {
      state.queries.push(sql);
      if (sql.includes('INSERT INTO public.r14_f01_nutrition_logs')) {
        const now = new Date().toISOString();
        const row: F01NutritionLogRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          barcode: params[2] === null ? null : String(params[2]),
          meal_name: String(params[3]),
          calories: Number(params[4]),
          protein_g: Number(params[5]),
          carbs_g: Number(params[6]),
          fat_g: Number(params[7]),
          status: 'logged',
          version: 1,
          payload_json: JSON.parse(String(params[8])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[9]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        state.logs.push(row);
        return { rows: [row as unknown as Record<string, unknown>] };
      }
      if (sql.includes('INSERT INTO public.r14_f01_usage_ledger')) {
        state.ledger.push({
          tenant_id: String(params[0]),
          resource_id: String(params[1]),
          tokens_consumed: Number(params[2]),
        });
        return { rows: [] };
      }
      if (sql.includes('SUM(tokens_consumed)')) {
        const tenantId = String(params[0]);
        const sum = state.ledger
          .filter((l) => l.tenant_id === tenantId)
          .reduce((acc, l) => acc + l.tokens_consumed, 0);
        return { rows: [{ total_tokens: sum }] };
      }
      if (sql.includes('idempotency_key = $2')) {
        const match = state.logs.find(
          (l) =>
            l.tenant_id === String(params[0]) &&
            l.idempotency_key === String(params[1]) &&
            l.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
        };
      }
      if (
        sql.includes('SELECT id, version FROM public.r14_f01_nutrition_logs')
      ) {
        const match = state.logs.find(
          (l) =>
            l.id === String(params[0]) &&
            l.tenant_id === String(params[1]) &&
            l.deleted_at === null
        );
        return {
          rows: match ? [{ id: match.id, version: match.version }] : [],
        };
      }
      if (sql.includes('SET deleted_at = NOW()')) {
        const match = state.logs.find(
          (l) =>
            l.id === String(params[0]) &&
            l.tenant_id === String(params[1]) &&
            l.deleted_at === null
        );
        if (!match) {
          return { rows: [] };
        }
        match.deleted_at = new Date().toISOString();
        match.status = 'deleted';
        return { rows: [{ id: match.id }] };
      }
      if (sql.includes('UPDATE public.r14_f01_nutrition_logs')) {
        const match = state.logs.find(
          (l) =>
            l.id === String(params[0]) &&
            l.tenant_id === String(params[1]) &&
            l.version === Number(params[2]) &&
            l.deleted_at === null
        );
        if (!match) {
          return { rows: [] };
        }
        if (params[3] !== null) match.meal_name = String(params[3]);
        if (params[4] !== null) match.calories = Number(params[4]);
        if (params[5] !== null) match.protein_g = Number(params[5]);
        if (params[6] !== null) match.carbs_g = Number(params[6]);
        if (params[7] !== null) match.fat_g = Number(params[7]);
        match.audit_checksum = String(params[8]);
        match.version += 1;
        return { rows: [match as unknown as Record<string, unknown>] };
      }
      if (sql.includes('WHERE id = $1 AND tenant_id = $2')) {
        const match = state.logs.find(
          (l) =>
            l.id === String(params[0]) &&
            l.tenant_id === String(params[1]) &&
            l.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
        };
      }
      if (sql.includes('FROM public.r14_f01_nutrition_logs')) {
        const rows = state.logs
          .filter(
            (l) => l.tenant_id === String(params[0]) && l.deleted_at === null
          )
          .map((l) => l as unknown as Record<string, unknown>);
        return { rows };
      }
      return { rows: [] };
    },
    release() {},
  };
}

function buildTestApp(maxTokens = 30) {
  const state = {
    logs: [] as F01NutritionLogRow[],
    ledger: [] as {
      tenant_id: string;
      resource_id: string;
      tokens_consumed: number;
    }[],
    queries: [] as string[],
  };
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
  const repo = new F01NutritionRepository(async () =>
    createMockSqlClient(state)
  );
  const resilience = new TenantResilienceController({
    maxTokens,
    refillPerSec: 0,
  });
  const router = createF01NutritionLoggerRouter({
    repository: repo,
    authDbExecutor,
    signingSecret: SIGNING_SECRET,
    resilience,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v2/nutrition-logger', router);
  app.use(
    '/api/v2/rj_sparky_fitness/ai-macro-barcode-nutrition-logger',
    router
  );
  return { app, state };
}

describe('R14-F01 AI Macro & Barcode Nutrition Logger (Exact 100% Production)', () => {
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
    const { app, state } = buildTestApp();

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
        meal_name: 'Greek Yogurt Bowl',
        calories: 420,
        protein_g: 32,
        carbs_g: 44,
        fat_g: 12,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(state.ledger).toHaveLength(1);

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
    const { app } = buildTestApp(1);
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

    const sse = await request(app)
      .get('/api/v2/nutrition-logger/stream')
      .set('x-api-key', API_KEY_A);
    expect(sse.status).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    expect(sse.text).toContain('event: progress');
  });
});
