import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientLike,
  type QueryResultLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import {
  F08ZkHealthVaultRepository,
  type F08VaultEntryStatus,
  type F08VaultRecordCategory,
  type F08ZkHealthVaultRow,
} from '../../core/zero-knowledge/f08ZkHealthVaultRepository.js';
import { createF08ZkHealthVaultRouter } from '../../routes/v2/f08ZkHealthVaultRoutes.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const API_KEY_OWNER_A = 'sf_f08_prod_key_owner_a_2026';
const API_KEY_READONLY_A = 'sf_f08_prod_key_readonly_a_2026';
const TEST_SIGNING_SECRET = 'r14-f08-zk-health-vault-test-signing-secret-2026';

interface RecordedSqlQuery {
  sql: string;
  params: unknown[];
}

function createStatefulMockVaultDb() {
  const rows: F08ZkHealthVaultRow[] = [];
  const recordedSql: RecordedSqlQuery[] = [];

  const client: DbClientLike = {
    async query(sql: string, params: unknown[] = []): Promise<QueryResultLike> {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      recordedSql.push({ sql: normalized, params: [...params] });

      if (normalized.startsWith('SELECT')) {
        if (normalized.includes('AND idempotency_key = $2')) {
          const tenantId = String(params[0]);
          const idempotencyKey = String(params[1]);
          const match = rows.find(
            (r) =>
              r.tenant_id === tenantId &&
              r.idempotency_key === idempotencyKey &&
              r.deleted_at === null
          );
          return {
            rows: match ? [{ ...match }] : [],
            rowCount: match ? 1 : 0,
          };
        }

        if (normalized.includes('WHERE id = $1 AND tenant_id = $2')) {
          const id = String(params[0]);
          const tenantId = String(params[1]);
          const match = rows.find(
            (r) =>
              r.id === id && r.tenant_id === tenantId && r.deleted_at === null
          );
          if (!match) {
            return { rows: [], rowCount: 0 };
          }
          if (normalized.startsWith('SELECT id, version')) {
            return {
              rows: [{ id: match.id, version: match.version }],
              rowCount: 1,
            };
          }
          return { rows: [{ ...match }], rowCount: 1 };
        }

        if (normalized.includes('FROM public.r14_f08_zk_health_vault')) {
          const tenantId = String(params[0]);
          const limit = Number(params[1] ?? 50);
          const matching = rows
            .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
            .slice(0, limit)
            .map((r) => ({ ...r }));
          return { rows: matching, rowCount: matching.length };
        }
      }

      if (normalized.startsWith('INSERT INTO public.r14_f08_zk_health_vault')) {
        const now = new Date().toISOString();
        const created: F08ZkHealthVaultRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          owner_actor_id: String(params[2]),
          idempotency_key: String(params[3]),
          record_label: String(params[4]),
          record_category: String(params[5]) as F08VaultRecordCategory,
          ciphertext_b64: String(params[6]),
          iv_b64: String(params[7]),
          auth_tag_b64: String(params[8]),
          key_version: Number(params[9]),
          capability_scope: String(params[10]),
          audit_checksum: String(params[11]),
          status: 'sealed',
          version: 1,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        rows.push(created);
        return { rows: [{ ...created }], rowCount: 1 };
      }

      if (normalized.startsWith('UPDATE public.r14_f08_zk_health_vault')) {
        if (normalized.includes('SET deleted_at = NOW()')) {
          const id = String(params[0]);
          const tenantId = String(params[1]);
          const target = rows.find(
            (r) =>
              r.id === id && r.tenant_id === tenantId && r.deleted_at === null
          );
          if (!target) {
            return { rows: [], rowCount: 0 };
          }
          const now = new Date().toISOString();
          target.deleted_at = now;
          target.status = 'deleted';
          target.version += 1;
          target.updated_at = now;
          return { rows: [{ id: target.id }], rowCount: 1 };
        }

        const id = String(params[0]);
        const tenantId = String(params[1]);
        const expectedVersion = Number(params[2]);
        const target = rows.find(
          (r) =>
            r.id === id &&
            r.tenant_id === tenantId &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        if (params[3] !== null && params[3] !== undefined) {
          target.record_label = String(params[3]);
        }
        if (params[4] !== null && params[4] !== undefined) {
          target.record_category = String(params[4]) as F08VaultRecordCategory;
        }
        if (params[5] !== null && params[5] !== undefined) {
          target.ciphertext_b64 = String(params[5]);
        }
        if (params[6] !== null && params[6] !== undefined) {
          target.iv_b64 = String(params[6]);
        }
        if (params[7] !== null && params[7] !== undefined) {
          target.auth_tag_b64 = String(params[7]);
        }
        if (params[8] !== null && params[8] !== undefined) {
          target.key_version = Number(params[8]);
        }
        if (params[9] !== null && params[9] !== undefined) {
          target.capability_scope = String(params[9]);
        }
        if (params[10] !== null && params[10] !== undefined) {
          target.status = String(params[10]) as F08VaultEntryStatus;
        }
        target.audit_checksum = String(params[11]);
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock vault DB: ${normalized}`);
    },
    release(): void {
      // no-op for mock client
    },
  };

  return {
    rows,
    recordedSql,
    clientFactory: async (_tenantId: string): Promise<DbClientLike> => client,
  };
}

function createMockAuthExecutor(): AuthDbExecutor {
  const apiKeyLookup = new Map<string, Record<string, unknown>>([
    [
      sha256Hex(API_KEY_OWNER_A),
      {
        id: 'key-owner-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ roles: ['owner'] }),
        enabled: true,
        expires_at: null,
      },
    ],
    [
      sha256Hex(API_KEY_READONLY_A),
      {
        id: 'key-readonly-a',
        reference_id: TENANT_A,
        permissions: JSON.stringify({ readOnly: true }),
        enabled: true,
        expires_at: null,
      },
    ],
  ]);

  return {
    async query(_sql: string, params?: unknown[]) {
      const keyHash = String(params?.[0] ?? '');
      const matched = apiKeyLookup.get(keyHash);
      return { rows: matched ? [matched] : [] };
    },
  };
}

function buildBearer(tenantId: string, roles: ProdRole[]): string {
  const token = signHmacToken(
    {
      sub: tenantId,
      tenantId,
      roles,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_SIGNING_SECRET
  );
  return `Bearer ${token}`;
}

function createTestApp(resilience?: TenantResilienceController) {
  const db = createStatefulMockVaultDb();
  const repo = new F08ZkHealthVaultRepository(db.clientFactory);
  const authDbExecutor = createMockAuthExecutor();
  const router = createF08ZkHealthVaultRouter({
    repository: repo,
    authDbExecutor,
    signingSecret: TEST_SIGNING_SECRET,
    resilience,
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v2/zk-health-vault', router);
  app.use(
    '/api/v2/rj_sparky_fitness/zero-knowledge-private-health-vault',
    router
  );
  return { app, db };
}

describe('R14-F08 Zero-Knowledge Private Health Vault — Production Backend', () => {
  it('enforces 401 on missing credentials or spoofable headers and 403 on read-only key or tenant mismatch', async () => {
    const { app } = createTestApp();

    const unauthRes = await request(app).get('/api/v2/zk-health-vault/entries');
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers['cache-control']).toBe('no-store');
    expect(unauthRes.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedRoleRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A)
      .set('x-actor-roles', 'owner')
      .send({
        record_label: 'Lipid Panel',
        record_category: 'labs',
        secret_payload: { ldl: 88, hdl: 64 },
      });
    expect(spoofedRoleRes.status).toBe(401);
    expect(spoofedRoleRes.body.error.code).toBe('UNAUTHENTICATED');

    const spoofedPermRes = await request(app)
      .get('/api/v2/zk-health-vault/entries')
      .set('Authorization', buildBearer(TENANT_A, ['owner']))
      .set('x-actor-permissions', 'vault:unseal');
    expect(spoofedPermRes.status).toBe(401);
    expect(spoofedPermRes.body.error.code).toBe('UNAUTHENTICATED');

    const readOnlyWriteRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_READONLY_A)
      .send({
        record_label: 'Lipid Panel',
        record_category: 'labs',
        secret_payload: { ldl: 88 },
      });
    expect(readOnlyWriteRes.status).toBe(403);
    expect(readOnlyWriteRes.body.error.code).toBe('FORBIDDEN_ROLE');

    const tenantMismatchRes = await request(app)
      .get('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A)
      .set('x-tenant-id', TENANT_B);
    expect(tenantMismatchRes.status).toBe(403);
    expect(tenantMismatchRes.body.error.code).toBe('TENANT_HEADER_MISMATCH');
  });

  it('returns 400 on invalid Zod payloads for create and patch', async () => {
    const { app } = createTestApp();

    const emptyLabelRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A)
      .send({
        record_label: '   ',
        record_category: 'labs',
        secret_payload: {},
      });
    expect(emptyLabelRes.status).toBe(400);
    expect(emptyLabelRes.body.error.code).toBe('VALIDATION_ERROR');

    const invalidCategoryRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A)
      .send({
        record_label: 'Genetic Panel',
        record_category: 'unknown_category',
        secret_payload: 'BRCA1-negative',
      });
    expect(invalidCategoryRes.status).toBe(400);
    expect(invalidCategoryRes.body.error.code).toBe('VALIDATION_ERROR');

    const invalidPatchRes = await request(app)
      .patch('/api/v2/zk-health-vault/entries/nonexistent-id')
      .set('x-api-key', API_KEY_OWNER_A)
      .send({ expected_version: 1 });
    expect(invalidPatchRes.status).toBe(400);
    expect(invalidPatchRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('seals payload with AES-256-GCM (never storing or leaking plaintext), deduplicates via Idempotency-Key, and unseals round-trip for authenticated owner', async () => {
    const { app, db } = createTestApp();
    const secretPayload = {
      biomarker: 'HbA1c',
      value_percent: 5.1,
      clinician_note: 'Top-secret quarterly metabolic panel',
    };

    const createRes = await request(app)
      .post(
        '/api/v2/rj_sparky_fitness/zero-knowledge-private-health-vault/entries'
      )
      .set('x-api-key', API_KEY_OWNER_A)
      .set('Idempotency-Key', 'vault-idem-001')
      .send({
        record_label: 'Q4 Metabolic Lab Vault',
        record_category: 'labs',
        secret_payload: secretPayload,
        capability_scope: 'owner:unseal',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.headers['cache-control']).toBe('no-store');
    expect(createRes.body.idempotent_replay).toBe(false);
    expect(createRes.body.data.encryption.algorithm).toBe('aes-256-gcm');
    expect(createRes.body.data.audit_checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(createRes.body.cloud_event.specversion).toBe('1.0');
    expect(createRes.body.cloud_event.type).toBe(
      'com.vitatalent.r14.zero_knowledge_private_health_vault.v1'
    );

    // Verify zero plaintext stored in DB row or leaked in create response
    expect(db.rows).toHaveLength(1);
    const storedRow = db.rows[0];
    expect(storedRow).toBeDefined();
    expect(storedRow?.ciphertext_b64).not.toBe(JSON.stringify(secretPayload));
    expect(storedRow?.ciphertext_b64).not.toContain('HbA1c');
    expect(storedRow?.ciphertext_b64).not.toContain('Top-secret');
    expect(JSON.stringify(createRes.body)).not.toContain('HbA1c');
    expect(JSON.stringify(createRes.body)).not.toContain('Top-secret');
    expect(JSON.stringify(createRes.body)).not.toContain(TEST_SIGNING_SECRET);

    const entryId = String(createRes.body.data.id);

    // Idempotent replay returns 200 without duplicating DB row
    const replayRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A)
      .set('Idempotency-Key', 'vault-idem-001')
      .send({
        record_label: 'Q4 Metabolic Lab Vault',
        record_category: 'labs',
        secret_payload: secretPayload,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotent_replay).toBe(true);
    expect(replayRes.body.data.id).toBe(entryId);
    expect(db.rows).toHaveLength(1);

    // List and GET metadata endpoints NEVER expose plaintext
    const listRes = await request(app)
      .get('/api/v2/zk-health-vault/entries')
      .set('x-api-key', API_KEY_OWNER_A);
    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);
    expect(JSON.stringify(listRes.body)).not.toContain('HbA1c');
    expect(JSON.stringify(listRes.body)).not.toContain('Top-secret');

    const getRes = await request(app)
      .get(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('x-api-key', API_KEY_OWNER_A);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.id).toBe(entryId);
    expect(JSON.stringify(getRes.body)).not.toContain('HbA1c');

    // Explicit POST /entries/:id/unseal decrypts round-trip for authenticated owner
    const unsealRes = await request(app)
      .post(`/api/v2/zk-health-vault/entries/${entryId}/unseal`)
      .set('x-api-key', API_KEY_OWNER_A)
      .send({ reason: 'Owner review during checkup' });
    expect(unsealRes.status).toBe(200);
    expect(unsealRes.headers['cache-control']).toBe('no-store');
    expect(unsealRes.body.unsealed_payload).toEqual(secretPayload);

    // Read-only key cannot unseal
    const roUnsealRes = await request(app)
      .post(`/api/v2/zk-health-vault/entries/${entryId}/unseal`)
      .set('x-api-key', API_KEY_READONLY_A);
    expect(roUnsealRes.status).toBe(403);
  });

  it('enforces optimistic locking (409 on stale version, 200 on matching version) and supports key rotation', async () => {
    const { app } = createTestApp();
    const bearer = buildBearer(TENANT_A, ['owner']);

    const createRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('Authorization', bearer)
      .send({
        record_label: 'VO2max Private Assessment',
        record_category: 'biometrics',
        secret_payload: 'VO2max=58.4 mL/kg/min',
      });
    expect(createRes.status).toBe(201);
    const entryId = String(createRes.body.data.id);
    const initialCiphertext = String(
      createRes.body.data.encryption.ciphertext_b64
    );

    const staleRes = await request(app)
      .patch(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('Authorization', bearer)
      .send({
        expected_version: 99,
        record_label: 'Stale Update',
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe('VERSION_CONFLICT');

    const rotateRes = await request(app)
      .patch(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('Authorization', bearer)
      .send({
        expected_version: 1,
        rotate_key: true,
        record_label: 'VO2max Private Assessment (Rotated)',
      });
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.data.version).toBe(2);
    expect(rotateRes.body.data.status).toBe('rotated');
    expect(rotateRes.body.data.encryption.key_version).toBe(2);
    expect(rotateRes.body.data.encryption.ciphertext_b64).not.toBe(
      initialCiphertext
    );

    // Verify rotated ciphertext decrypts cleanly to original plaintext
    const unsealAfterRotate = await request(app)
      .post(`/api/v2/zk-health-vault/entries/${entryId}/unseal`)
      .set('Authorization', bearer);
    expect(unsealAfterRotate.status).toBe(200);
    expect(unsealAfterRotate.body.unsealed_payload).toBe(
      'VO2max=58.4 mL/kg/min'
    );
  });

  it('soft-deletes entries and prevents resurrection on GET, unseal, and repeat DELETE', async () => {
    const { app } = createTestApp();
    const bearer = buildBearer(TENANT_A, ['member']);

    const createRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('Authorization', bearer)
      .send({
        record_label: 'Prescription History',
        record_category: 'medications',
        secret_payload: { medication: 'Vitamin D3 4000 IU' },
      });
    expect(createRes.status).toBe(201);
    const entryId = String(createRes.body.data.id);

    const deleteRes = await request(app)
      .delete(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('Authorization', bearer);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);

    const getAfterDelete = await request(app)
      .get(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('Authorization', bearer);
    expect(getAfterDelete.status).toBe(404);

    const unsealAfterDelete = await request(app)
      .post(`/api/v2/zk-health-vault/entries/${entryId}/unseal`)
      .set('Authorization', bearer);
    expect(unsealAfterDelete.status).toBe(404);

    const secondDelete = await request(app)
      .delete(`/api/v2/zk-health-vault/entries/${entryId}`)
      .set('Authorization', bearer);
    expect(secondDelete.status).toBe(404);

    const listAfterDelete = await request(app)
      .get('/api/v2/zk-health-vault/entries')
      .set('Authorization', bearer);
    expect(listAfterDelete.status).toBe(200);
    expect(listAfterDelete.body.data).toHaveLength(0);
  });

  it('enforces per-tenant 429 rate limiting, serves SSE stream without plaintext, and reports /healthz', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
    });
    const { app } = createTestApp(tightResilience);
    const bearer = buildBearer(TENANT_A, ['owner']);

    const createRes = await request(app)
      .post('/api/v2/zk-health-vault/entries')
      .set('Authorization', bearer)
      .send({
        record_label: 'Genomic Screening',
        record_category: 'genomics',
        secret_payload: 'CONFIDENTIAL-GENOME-MARKER-XYZ',
      });
    expect(createRes.status).toBe(201);
    const entryId = String(createRes.body.data.id);

    const streamRes = await request(app)
      .get(`/api/v2/zk-health-vault/entries/${entryId}/stream`)
      .set('Authorization', bearer);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.headers['cache-control']).toBe('no-store');
    expect(streamRes.text).toContain('event: vault.sealed_snapshot');
    expect(streamRes.text).toContain('event: vault.heartbeat');
    expect(streamRes.text).not.toContain('CONFIDENTIAL-GENOME-MARKER-XYZ');

    // 3rd token-consuming request hits 429 rate limit
    const rateLimitedRes = await request(app)
      .get('/api/v2/zk-health-vault/entries')
      .set('Authorization', bearer);
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.body.error.code).toBe('RATE_LIMITED');

    // /healthz remains accessible and reports tenant status
    const healthRes = await request(app)
      .get('/api/v2/zk-health-vault/healthz')
      .set('Authorization', bearer);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['cache-control']).toBe('no-store');
    expect(healthRes.body.feature).toBe('R14-F08');
    expect(healthRes.body.status).toBe('healthy');
    expect(healthRes.body.circuit_open).toBe(false);
  });
});
