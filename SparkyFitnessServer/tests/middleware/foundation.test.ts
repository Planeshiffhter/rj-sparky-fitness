import express from 'express';
// @ts-expect-error TS7016 — the workspace does not ship supertest declarations
import request from 'supertest';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createProdAuthGuard,
  verifyHmacToken,
  signHmacToken,
} from '../../middleware/prodAuthGuard.js';
import { registerProdV2Routes } from '../../routes/v2/registerProdV2Routes.js';
import {
  encryptAes256Gcm,
  decryptAes256Gcm,
  resolveRequiredSigningSecret,
  computeHmacSha256Hex,
  verifyHmacSha256Hex,
  isAcyclicDag,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';

const secret = randomBytes(32).toString('base64');
const actor = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';

describe('R14 foundation', () => {
  it('uses independently salted, authenticated values and rejects truncation and tampering', () => {
    const a = encryptAes256Gcm('private', secret);
    const b = encryptAes256Gcm('private', secret);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(decryptAes256Gcm(a, secret)).toBe('private');
    expect(() =>
      decryptAes256Gcm({ ...a, authTag: a.authTag.slice(0, 16) }, secret)
    ).toThrow();
    expect(() =>
      decryptAes256Gcm({ ...a, ciphertext: b.ciphertext }, secret)
    ).toThrow();
    expect(() => decryptAes256Gcm(a, secret + 'x')).toThrow();
  });
  it('reads pre-upgrade records without falling back for damaged v2 data', () => {
    const iv = randomBytes(12);
    const cipher = createCipheriv(
      'aes-256-gcm',
      createHash('sha256').update(secret).digest(),
      iv
    );
    const ciphertext = Buffer.concat([
      cipher.update('old'),
      cipher.final(),
    ]).toString('base64');
    expect(
      decryptAes256Gcm(
        {
          ciphertext,
          iv: iv.toString('base64'),
          authTag: cipher.getAuthTag().toString('base64'),
        },
        secret
      )
    ).toBe('old');
  });
  it('requires a configured secret, verifies signatures and rejects expired claims', () => {
    expect(() => resolveRequiredSigningSecret('  ')).toThrow();
    expect(() => computeHmacSha256Hex('message', '')).toThrow();
    const signature = computeHmacSha256Hex('message', secret);
    expect(verifyHmacSha256Hex('message', signature, secret)).toBe(true);
    expect(verifyHmacSha256Hex('other', signature, secret)).toBe(false);
    const token = signHmacToken(
      { sub: actor, tenantId: actor, roles: ['member'], exp: 20 },
      secret
    );
    expect(verifyHmacToken(token, secret, 20000)).toBeNull();
  });
  it('handles a wide DAG and rejects a cycle', () => {
    expect(
      isAcyclicDag(
        Array.from({ length: 10000 }, (_, i) => String(i)),
        []
      )
    ).toBe(true);
    expect(
      isAcyclicDag(
        ['x', 'y'],
        [
          { from: 'x', to: 'y' },
          { from: 'y', to: 'x' },
        ]
      )
    ).toBe(false);
  });
  it('does not allow a caller to spend outside the verified request context', () => {
    expect(() =>
      new TenantResilienceController().consumeRateToken(actor)
    ).toThrow('admission');
  });
  it('enforces read-only API keys even without a per-route write flag', async () => {
    const app = express();
    const guard = createProdAuthGuard({
      requiredRoles: ['viewer'],
      dbExecutor: {
        query: vi
          .fn()
          .mockResolvedValue({
            rows: [
              {
                reference_id: actor,
                enabled: true,
                permissions: JSON.stringify({ sparky: ['read'] }),
              },
            ],
          }),
      },
    });
    app.all('/data', guard, (_req, res) => {
      res.sendStatus(204);
    });
    expect((await request(app).get('/data').set('x-api-key', 'k')).status).toBe(
      204
    );
    expect(
      (await request(app).patch('/data').set('x-api-key', 'k')).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/data')
          .set('x-api-key', 'k')
          .set('x-actor-id', other)
      ).status
    ).toBe(403);
  });
  it('denies implicit profile switching, including a signed cross-tenant claim', async () => {
    const app = express();
    app.get(
      '/data',
      createProdAuthGuard({ feature: 'f05', signingSecret: secret }),
      (_req, res) => {
        res.sendStatus(204);
      }
    );
    const token = signHmacToken(
      {
        sub: actor,
        tenantId: other,
        roles: ['coach'],
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      secret
    );
    expect(
      (
        await request(app)
          .get('/data')
          .set('Authorization', 'Bearer ' + token)
      ).status
    ).toBe(403);
  });
  it('publishes an authenticated catalog only for installed modules', async () => {
    const app = express();
    app.use((req, _res, next) => {
      if (req.header('x-session') === 'valid') {
        req.authenticatedUserId = actor;
        req.activeUserId = actor;
      }
      next();
    });
    const count = await registerProdV2Routes(app);
    const url = '/api/v2/fitness-workbenches';
    expect((await request(app).get(url)).status).toBe(401);
    const ok = await request(app).get(url).set('x-session', 'valid');
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.body.features).toHaveLength(count);
    expect(new Set(ok.body.features).size).toBe(count);
  });
});
