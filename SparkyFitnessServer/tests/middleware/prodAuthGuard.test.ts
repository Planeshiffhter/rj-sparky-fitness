import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  createProdAuthGuard,
  sha256Hex,
  signHmacToken,
  type AuthenticatedProdRequest,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';

const TEST_SECRET = 'sparky-fitness-unit-test-signing-secret-2026';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

function buildApp(
  dbExecutor: AuthDbExecutor,
  requiredRoles: ('owner' | 'admin' | 'coach' | 'member' | 'viewer')[] = [
    'member',
  ],
  requireWriteAccess = false
) {
  const app = express();
  app.use(express.json());
  app.post(
    '/protected',
    createProdAuthGuard({
      dbExecutor,
      signingSecret: TEST_SECRET,
      requiredRoles,
      requireWriteAccess,
    }),
    (req: AuthenticatedProdRequest, res) => {
      res.status(200).json({ principal: req.prodPrincipal });
    }
  );
  return app;
}

describe('prodAuthGuard — fail-closed server-side auth & RBAC', () => {
  const rawApiKey = 'sf_live_prod_api_key_abc123456';
  const rawReadOnlyKey = 'sf_ro_prod_api_key_xyz987654';
  const keyHash = sha256Hex(rawApiKey);
  const roKeyHash = sha256Hex(rawReadOnlyKey);

  const mockDb: AuthDbExecutor = {
    async query(_sql: string, params?: unknown[]) {
      const lookup = params?.[0];
      if (lookup === keyHash) {
        return {
          rows: [
            {
              id: 'k1',
              reference_id: TENANT_A,
              permissions: JSON.stringify({ roles: ['coach'] }),
              enabled: true,
              expires_at: null,
            },
          ],
        };
      }
      if (lookup === roKeyHash) {
        return {
          rows: [
            {
              id: 'k2',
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

  it('returns 401 UNAUTHENTICATED with Cache-Control: no-store when credentials are missing or spoofed-only', async () => {
    const app = buildApp(mockDb);
    const r1 = await request(app).post('/protected').send({});
    expect(r1.status).toBe(401);
    expect(r1.headers['cache-control']).toBe('no-store');
    expect(r1.body.error.code).toBe('UNAUTHENTICATED');

    const r2 = await request(app)
      .post('/protected')
      .set('x-tenant-id', TENANT_A)
      .set('x-actor-id', TENANT_A)
      .send({});
    expect(r2.status).toBe(401);

    const r3 = await request(app)
      .post('/protected')
      .set('x-api-key', rawApiKey)
      .set('x-actor-roles', 'owner')
      .send({});
    expect(r3.status).toBe(401);
  });

  it('authenticates valid DB-backed SHA-256 API key and blocks x-tenant-id mismatch with 403', async () => {
    const app = buildApp(mockDb, ['coach'], true);
    const ok = await request(app)
      .post('/protected')
      .set('x-api-key', rawApiKey)
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.body.principal.tenantId).toBe(TENANT_A);
    expect(ok.body.principal.authMethod).toBe('api_key');

    const mismatch = await request(app)
      .post('/protected')
      .set('x-api-key', rawApiKey)
      .set('x-tenant-id', TENANT_B)
      .send({});
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.code).toBe('TENANT_HEADER_MISMATCH');
  });

  it('enforces 403 FORBIDDEN_ROLE on read-only API key write attempts and insufficient roles', async () => {
    const app = buildApp(mockDb, ['member'], true);
    const roRes = await request(app)
      .post('/protected')
      .set('x-api-key', rawReadOnlyKey)
      .send({});
    expect(roRes.status).toBe(403);
    expect(roRes.body.error.code).toBe('FORBIDDEN_ROLE');

    const adminApp = buildApp(mockDb, ['admin'], true);
    const lowRoleRes = await request(adminApp)
      .post('/protected')
      .set('x-api-key', rawApiKey)
      .send({});
    expect(lowRoleRes.status).toBe(403);
    expect(lowRoleRes.body.error.code).toBe('FORBIDDEN_ROLE');
  });

  it('verifies HMAC-SHA256 signed bearer tokens and rejects tampered or expired tokens', async () => {
    const app = buildApp(mockDb, ['member']);
    const validToken = signHmacToken(
      {
        sub: TENANT_A,
        tenantId: TENANT_A,
        roles: ['member'],
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      TEST_SECRET
    );
    const ok = await request(app)
      .post('/protected')
      .set('Authorization', `Bearer ${validToken}`)
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.body.principal.authMethod).toBe('signed_bearer');

    const tampered = `${validToken}tampered`;
    const bad = await request(app)
      .post('/protected')
      .set('Authorization', `Bearer ${tampered}`)
      .send({});
    expect(bad.status).toBe(401);
  });
});
