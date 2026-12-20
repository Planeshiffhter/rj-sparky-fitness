import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  createF18E2eeAuditLedgerRouter,
  F18_CLOUD_EVENT_TYPE,
} from '../../routes/v2/f18E2eeAuditLedgerRoutes.js';
import { GENESIS_PREV_HASH } from '../../security/e2ee/f18E2eeAuditLedgerRepository.js';

const TEST_SIGNING_SECRET = 'f18-prod-test-signing-secret-2026-vault-key';

interface LedgerSqlRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  actor_id: string;
  vault_scope: string;
  action: string;
  key_version: string;
  ciphertext_b64: string;
  iv_b64: string;
  auth_tag_b64: string;
  prev_hash: string;
  entry_hash: string;
  idempotency_key: string;
  status: string;
  metadata: Record<string, unknown>;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockLedgerDbFactory(): {
  factory: DbClientFactory;
  rows: LedgerSqlRow[];
} {
  const rows: LedgerSqlRow[] = [];
  let tickMs = Date.parse('2026-12-19T00:00:00.000Z');

  const nextIso = (): string => {
    tickMs += 1000;
    return new Date(tickMs).toISOString();
  };

  const client: DbClientLike = {
    query: async (
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResultLike> => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1 AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const idempotencyKey = String(params[1] ?? '');
        const found = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === idempotencyKey &&
            r.deleted_at === null
        );
        return { rows: found ? [{ ...found }] : [] };
      }

      if (normalized.startsWith('SELECT entry_hash FROM')) {
        const tenantId = String(params[0] ?? '');
        const matching = rows
          .filter((r) => r.tenant_id === tenantId)
          .sort((a, b) =>
            b.created_at === a.created_at
              ? b.id.localeCompare(a.id)
              : b.created_at.localeCompare(a.created_at)
          );
        const latest = matching[0];
        return { rows: latest ? [{ entry_hash: latest.entry_hash }] : [] };
      }

      if (normalized.startsWith('INSERT INTO')) {
        const now = nextIso();
        const metadataRaw =
          typeof params[12] === 'string'
            ? (JSON.parse(params[12]) as Record<string, unknown>)
            : {};
        const inserted: LedgerSqlRow = {
          id: String(params[0] ?? ''),
          tenant_id: String(params[1] ?? ''),
          actor_id: String(params[2] ?? ''),
          vault_scope: String(params[3] ?? ''),
          action: String(params[4] ?? ''),
          key_version: String(params[5] ?? 'v1'),
          ciphertext_b64: String(params[6] ?? ''),
          iv_b64: String(params[7] ?? ''),
          auth_tag_b64: String(params[8] ?? ''),
          prev_hash: String(params[9] ?? GENESIS_PREV_HASH),
          entry_hash: String(params[10] ?? ''),
          idempotency_key: String(params[11] ?? ''),
          status: 'sealed',
          metadata: metadataRaw,
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.push(inserted);
        return { rows: [{ ...inserted }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1 AND id = $2')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const found = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        return { rows: found ? [{ ...found }] : [] };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('WHERE tenant_id = $1 AND deleted_at IS NULL')
      ) {
        const tenantId = String(params[0] ?? '');
        const limit = typeof params[1] === 'number' ? params[1] : 50;
        const matching = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .sort((a, b) =>
            b.created_at === a.created_at
              ? b.id.localeCompare(a.id)
              : b.created_at.localeCompare(a.created_at)
          )
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matching };
      }

      if (
        normalized.startsWith('UPDATE') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const expectedVersion = Number(params[2] ?? 0);
        const nextStatus =
          typeof params[3] === 'string' ? params[3] : undefined;
        const nextMetadata =
          typeof params[4] === 'string'
            ? (JSON.parse(params[4]) as Record<string, unknown>)
            : undefined;
        const found = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!found) {
          return { rows: [], rowCount: 0 };
        }
        if (nextStatus !== undefined) {
          found.status = nextStatus;
        }
        if (nextMetadata !== undefined) {
          found.metadata = nextMetadata;
        }
        found.version += 1;
        found.updated_at = nextIso();
        return { rows: [{ ...found }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE') &&
        normalized.includes('SET deleted_at = NOW()')
      ) {
        const tenantId = String(params[0] ?? '');
        const id = String(params[1] ?? '');
        const found = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        if (!found) {
          return { rows: [], rowCount: 0 };
        }
        const now = nextIso();
        found.deleted_at = now;
        found.updated_at = now;
        return { rows: [{ id: found.id }], rowCount: 1 };
      }

      return { rows: [] };
    },
    release: () => undefined,
  };

  const factory: DbClientFactory = async () => client;
  return { factory, rows };
}

function createMockAuthExecutor(
  apiKeyMap: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    query: async (_sql: string, params: unknown[] = []) => {
      const keyHash = String(params[0] ?? '');
      const row = apiKeyMap.get(keyHash);
      return { rows: row ? [row] : [] };
    },
  };
}

function buildTestApp(opts?: {
  resilience?: TenantResilienceController;
  apiKeys?: Map<string, Record<string, unknown>>;
}) {
  const { factory, rows } = createMockLedgerDbFactory();
  const apiKeyMap = opts?.apiKeys ?? new Map<string, Record<string, unknown>>();
  const dbExecutor = createMockAuthExecutor(apiKeyMap);
  const app = express();
  app.use(express.json());
  const router = createF18E2eeAuditLedgerRouter({
    dbClientFactory: factory,
    signingSecret: TEST_SIGNING_SECRET,
    resilience: opts?.resilience,
    authOptions: {
      dbExecutor,
      signingSecret: TEST_SIGNING_SECRET,
    },
  });
  app.use('/api/v2/e2ee-audit-ledger', router);
  app.use(
    '/api/v2/rj_sparky_fitness/r08-zero-knowledge-e2ee-sensitive-vault-mode',
    router
  );
  return { app, rows };
}

function issueToken(
  tenantId: string,
  roles: ('owner' | 'admin' | 'coach' | 'member' | 'viewer')[] = ['owner']
): string {
  return signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
}

describe('R14-F18 Zero-Knowledge E2EE Sensitive Vault Mode Audit Ledger', () => {
  it('serves /healthz with no-store header and route metadata', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v2/e2ee-audit-ledger/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe('ok');
    expect(res.body.feature).toBe('R14-F18');
    expect(res.body.table).toBe('public.r14_f18_security_audit_ledger');
  });

  it('enforces 401 for unauthenticated/spoofed requests and 403 for tenant mismatch or read-only/viewer writes', async () => {
    const readOnlyRawKey = 'sk-f18-readonly-key-001';
    const apiKeys = new Map<string, Record<string, unknown>>([
      [
        sha256Hex(readOnlyRawKey),
        {
          id: 'key-ro-1',
          reference_id: 'tenant-auth-1',
          permissions: JSON.stringify({ readOnly: true }),
          enabled: true,
          expires_at: null,
        },
      ],
    ]);
    const { app } = buildTestApp({ apiKeys });

    const unauth = await request(app).get('/api/v2/e2ee-audit-ledger/entries');
    expect(unauth.status).toBe(401);
    expect(unauth.headers['cache-control']).toBe('no-store');

    const spoofed = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('x-actor-roles', 'owner');
    expect(spoofed.status).toBe(401);

    const ownerToken = issueToken('tenant-auth-1', ['owner']);
    const tenantMismatch = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-tenant-id', 'tenant-other-999');
    expect(tenantMismatch.status).toBe(403);

    const readOnlyWrite = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('x-api-key', readOnlyRawKey)
      .send({
        vaultScope: 'medical_records',
        action: 'vault.seal',
        sensitivePayload: { bloodPanel: 'confidential' },
      });
    expect(readOnlyWrite.status).toBe(403);

    const viewerToken = issueToken('tenant-auth-1', ['viewer']);
    const viewerWrite = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        vaultScope: 'medical_records',
        action: 'vault.seal',
        sensitivePayload: { note: 'secret' },
      });
    expect(viewerWrite.status).toBe(403);
  });

  it('rejects invalid payloads with 400', async () => {
    const { app } = buildTestApp();
    const token = issueToken('tenant-validation-1');

    const res = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${token}`)
      .send({
        vaultScope: '',
        action: '',
        sensitivePayload: {},
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PAYLOAD');
  });

  it('seals payloads with AES-256-GCM, maintains SHA-256 hash chain, replays idempotently, and verifies round-trip', async () => {
    const { app } = buildTestApp();
    const token = issueToken('tenant-vault-1');
    const secretPayload = {
      recordType: 'dexa_scan',
      bodyFatPct: 14.2,
      physicianNote: 'zero-knowledge-only',
    };

    const firstRes = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/r08-zero-knowledge-e2ee-sensitive-vault-mode/entries'
      )
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f18-001')
      .send({
        vaultScope: 'biometric_vault',
        action: 'vault.seal',
        keyVersion: 'vk-2026-01',
        sensitivePayload: secretPayload,
        metadata: { device: 'ios-enclave' },
      });

    expect(firstRes.status).toBe(201);
    expect(firstRes.headers['cache-control']).toBe('no-store');
    expect(firstRes.body.replayed).toBe(false);
    expect(firstRes.body.entry.prevHash).toBe(GENESIS_PREV_HASH);
    expect(firstRes.body.entry.entryHash).toMatch(/^[a-f0-9]{64}$/);
    expect(firstRes.body.entry.ciphertextB64).toBeTruthy();
    expect(firstRes.body.entry.ciphertextB64).not.toContain(
      'zero-knowledge-only'
    );
    expect(firstRes.body.entry.ivB64).toBeTruthy();
    expect(firstRes.body.entry.authTagB64).toBeTruthy();
    expect(firstRes.body.cloudEvent.specversion).toBe('1.0');
    expect(firstRes.body.cloudEvent.type).toBe(F18_CLOUD_EVENT_TYPE);

    const replayRes = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f18-001')
      .send({
        vaultScope: 'biometric_vault',
        action: 'vault.seal',
        keyVersion: 'vk-2026-01',
        sensitivePayload: secretPayload,
      });

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.entry.id).toBe(firstRes.body.entry.id);
    expect(replayRes.body.entry.entryHash).toBe(firstRes.body.entry.entryHash);

    const secondRes = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f18-002')
      .send({
        vaultScope: 'biometric_vault',
        action: 'vault.rotate_key',
        keyVersion: 'vk-2026-02',
        sensitivePayload: { rotated: true },
      });

    expect(secondRes.status).toBe(201);
    expect(secondRes.body.entry.prevHash).toBe(firstRes.body.entry.entryHash);
    expect(secondRes.body.entry.entryHash).not.toBe(
      firstRes.body.entry.entryHash
    );

    const verifyRes = await request(app)
      .post(
        `/api/v2/e2ee-audit-ledger/entries/${firstRes.body.entry.id}/verify`
      )
      .set('Authorization', `Bearer ${token}`);

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.hashChainValid).toBe(true);
    expect(verifyRes.body.decryptionValid).toBe(true);
    expect(verifyRes.body.decryptedPayload).toEqual(secretPayload);
  });

  it('enforces PATCH optimistic locking (409/200), DELETE soft-delete non-resurrection (404), and SSE stream', async () => {
    const { app } = buildTestApp();
    const token = issueToken('tenant-lifecycle-1');

    const created = await request(app)
      .post('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-lifecycle-1')
      .send({
        vaultScope: 'recovery_keys',
        action: 'vault.seal',
        sensitivePayload: { shard: 'alpha-9' },
      });

    expect(created.status).toBe(201);
    const entryId = String(created.body.entry.id);

    const conflictPatch = await request(app)
      .patch(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expectedVersion: 99,
        status: 'verified',
      });
    expect(conflictPatch.status).toBe(409);
    expect(conflictPatch.body.error.code).toBe('VERSION_CONFLICT');

    const okPatch = await request(app)
      .patch(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expectedVersion: 1,
        status: 'verified',
        metadata: { auditedBy: 'owner-check' },
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.entry.version).toBe(2);
    expect(okPatch.body.entry.status).toBe('verified');
    expect(okPatch.body.entry.metadata).toEqual({ auditedBy: 'owner-check' });

    const streamRes = await request(app)
      .get(`/api/v2/e2ee-audit-ledger/entries/${entryId}/stream`)
      .set('Authorization', `Bearer ${token}`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.headers['cache-control']).toBe('no-store');
    expect(streamRes.text).toContain('event: ledger.snapshot');
    expect(streamRes.text).toContain('event: ledger.chain');
    expect(streamRes.text).toContain(F18_CLOUD_EVENT_TYPE);

    const deleteRes = await request(app)
      .delete(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body).toEqual({ deleted: true, id: entryId });

    const getAfterDelete = await request(app)
      .get(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfterDelete.status).toBe(404);

    const patchAfterDelete = await request(app)
      .patch(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedVersion: 2, status: 'archived' });
    expect(patchAfterDelete.status).toBe(404);

    const deleteAgain = await request(app)
      .delete(`/api/v2/e2ee-audit-ledger/entries/${entryId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting without impacting other tenants', async () => {
    const resilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = buildTestApp({ resilience });

    const tokenA = issueToken('tenant-rate-a');
    const tokenB = issueToken('tenant-rate-b');

    const r1 = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${tokenA}`);
    const r2 = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${tokenA}`);
    const r3 = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    const rOther = await request(app)
      .get('/api/v2/e2ee-audit-ledger/entries')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(rOther.status).toBe(200);
  });
});
