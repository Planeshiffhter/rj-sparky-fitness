import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  type DbClientFactory,
  type DbClientLike,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthDbExecutor,
  sha256Hex,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { createF16ApiKeyGrantsRouter } from '../../routes/v2/f16ApiKeyGrantsRoutes.js';
import {
  type F16ApiKeyGrantRow,
  F16ApiKeyGrantsRepository,
} from '../../sdk/v1/f16ApiKeyGrantsRepository.js';

const TENANT_A = '00000000-0000-4000-8000-000000001601';
const TENANT_B = '00000000-0000-4000-8000-000000001602';
const SECRET =
  'f16-prod-test-signing-secret-with-high-entropy-64-chars-0123456789';
const READONLY_KEY = 'sk_live_f16_readonly_key_001';
const WRITE_KEY = 'sk_live_f16_write_key_002';

function makeBearer(tenantId: string): string {
  return `Bearer ${signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles: ['member'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    SECRET
  )}`;
}

function createMockAuthDb(): AuthDbExecutor {
  const rowsByHash = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(READONLY_KEY),
      {
        id: 'k-ro',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(WRITE_KEY),
      {
        id: 'k-rw',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['member'] }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);
  return {
    async query(_sql: string, params: unknown[] = []) {
      const found = rowsByHash.get(String(params[0] ?? ''));
      return { rows: found ? [found] : [] };
    },
  };
}

function createMockPg() {
  const rows: F16ApiKeyGrantRow[] = [];
  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('idempotency_key = $2')
      ) {
        const match = rows.find(
          (r) =>
            r.tenant_id === String(params[0]) &&
            r.idempotency_key === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (normalized.startsWith('INSERT INTO public.r14_f16_api_key_grants')) {
        const now = new Date().toISOString();
        const row: F16ApiKeyGrantRow = {
          id: randomUUID(),
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          sdk_target: String(params[2]),
          grant_name: String(params[3]),
          key_hash: String(params[4]),
          scopes: JSON.parse(String(params[5])) as string[],
          status: 'active',
          version: 1,
          payload_json: JSON.parse(String(params[6])) as Record<
            string,
            unknown
          >,
          audit_checksum: String(params[7]),
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE id = $1')
      ) {
        const match = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        return {
          rows: match ? [match as unknown as Record<string, unknown>] : [],
          rowCount: match ? 1 : 0,
        };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1')
      ) {
        const matched = rows.filter(
          (r) => r.tenant_id === String(params[0]) && r.deleted_at === null
        );
        return {
          rows: matched.map((m) => m as unknown as Record<string, unknown>),
          rowCount: matched.length,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f16_api_key_grants') &&
        normalized.includes('version = $3')
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.version === Number(params[2]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        if (params[3] !== null) row.grant_name = String(params[3]);
        if (params[5] !== null) row.status = String(params[5]);
        row.audit_checksum = String(params[6]);
        row.version += 1;
        row.updated_at = new Date().toISOString();
        return {
          rows: [row as unknown as Record<string, unknown>],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f16_api_key_grants') &&
        normalized.includes("status = 'deleted'")
      ) {
        const row = rows.find(
          (r) =>
            r.id === String(params[0]) &&
            r.tenant_id === String(params[1]) &&
            r.deleted_at === null
        );
        if (!row) return { rows: [], rowCount: 0 };
        row.deleted_at = new Date().toISOString();
        row.status = 'deleted';
        return { rows: [{ id: row.id }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {
      // no-op
    },
  };
  const clientFactory: DbClientFactory = async () => client;
  return { clientFactory, rows };
}

function buildTestApp(maxTokens = 100) {
  const mockPg = createMockPg();
  const app = express();
  app.use(express.json());
  const router = createF16ApiKeyGrantsRouter({
    repository: new F16ApiKeyGrantsRepository(mockPg.clientFactory),
    resilience: new TenantResilienceController({ maxTokens, refillPerSec: 0 }),
    authOptions: { signingSecret: SECRET, dbExecutor: createMockAuthDb() },
  });
  app.use('/api/v2/sdk-grants', router);
  app.use(
    '/api/v2/rj_sparky_fitness/frozen-v1-0-openapi-grpc-typed-client-sdks',
    router
  );
  return { app, mockPg };
}

describe('R14-F16 Frozen v1.0 OpenAPI/gRPC & Typed Client SDKs — Production Backend', () => {
  it('enforces 401/403 auth guard and blocks spoofable headers and read-only keys', async () => {
    const { app } = buildTestApp();
    expect(
      (
        await request(app)
          .get('/api/v2/sdk-grants/grants')
          .set('x-tenant-id', TENANT_A)
          .set('x-actor-roles', 'admin')
      ).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/v2/sdk-grants/grants')
          .set('x-api-key', READONLY_KEY)
          .send({ grant_name: 'Mobile SDK' })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .get('/api/v2/sdk-grants/grants')
          .set('Authorization', makeBearer(TENANT_A))
          .set('x-tenant-id', TENANT_B)
      ).status
    ).toBe(403);
  });

  it('validates Zod (400), issues SHA-256 hashed grant + CloudEvents + dedup, locks (409), streams SSE, and soft-deletes', async () => {
    const { app, mockPg } = buildTestApp();
    const auth = makeBearer(TENANT_A);

    expect(
      (
        await request(app)
          .post('/api/v2/sdk-grants/grants')
          .set('Authorization', auth)
          .send({ grant_name: '' })
      ).status
    ).toBe(400);

    const created = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/frozen-v1-0-openapi-grpc-typed-client-sdks/grants'
      )
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f16-1')
      .send({
        sdk_target: 'typescript-v1',
        grant_name: 'Partner TS SDK',
        scopes: ['read', 'write'],
      });
    expect(created.status).toBe(201);
    expect(created.body.item.key_hash).toHaveLength(64);
    expect(created.headers['cache-control']).toBe('no-store');

    const replay = await request(app)
      .post('/api/v2/sdk-grants/grants')
      .set('x-api-key', WRITE_KEY)
      .set('Idempotency-Key', 'idem-f16-1')
      .send({
        sdk_target: 'typescript-v1',
        grant_name: 'Partner TS SDK',
        scopes: ['read', 'write'],
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent_replay).toBe(true);
    expect(mockPg.rows).toHaveLength(1);

    const id = String(created.body.item.id);
    expect(
      (
        await request(app)
          .patch(`/api/v2/sdk-grants/grants/${id}`)
          .set('Authorization', auth)
          .send({ expected_version: 9, status: 'rotated' })
      ).status
    ).toBe(409);

    const updated = await request(app)
      .patch(`/api/v2/sdk-grants/grants/${id}`)
      .set('Authorization', auth)
      .send({ expected_version: 1, status: 'rotated' });
    expect(updated.status).toBe(200);
    expect(updated.body.item.version).toBe(2);

    const sse = await request(app)
      .get(`/api/v2/sdk-grants/grants/${id}/stream`)
      .set('Authorization', auth);
    expect(sse.status).toBe(200);
    expect(sse.text).toContain('event: sdk.grant');

    expect(
      (
        await request(app)
          .delete(`/api/v2/sdk-grants/grants/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v2/sdk-grants/grants/${id}`)
          .set('Authorization', auth)
      ).status
    ).toBe(404);
  });

  it('enforces 429 rate limiting and exposes /healthz', async () => {
    const { app } = buildTestApp(1);
    const health = await request(app).get('/api/v2/sdk-grants/healthz');
    expect(health.status).toBe(200);
    expect(health.body.feature).toBe('R14-F16');

    const auth = makeBearer(TENANT_A);
    expect(
      (
        await request(app)
          .get('/api/v2/sdk-grants/grants')
          .set('Authorization', auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v2/sdk-grants/grants')
          .set('Authorization', auth)
      ).status
    ).toBe(429);
  });
});
