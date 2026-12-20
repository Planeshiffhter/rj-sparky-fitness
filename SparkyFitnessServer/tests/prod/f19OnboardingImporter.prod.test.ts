import express, { type Express } from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TenantResilienceController,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import {
  sha256Hex,
  signHmacToken,
  type AuthDbExecutor,
  type ProdRole,
} from '../../middleware/prodAuthGuard.js';
import { createF19OnboardingImporterRouter } from '../../routes/v2/f19OnboardingImporterRoutes.js';

const TEST_SIGNING_SECRET = 'r14-f19-prod-test-signing-secret-32chars';
const TENANT_A = 'tenant-alpha-onboarding';
const TENANT_B = 'tenant-beta-onboarding';

interface OnboardingRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  session_name: string;
  source_platform: string;
  template_id: string | null;
  current_step: number;
  total_steps: number;
  completed_steps: string[];
  status: string;
  imported_records_count: number;
  failed_records_count: number;
  template_config: Record<string, unknown>;
  import_summary: Record<string, unknown>;
  idempotency_key: string | null;
  request_hash: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function createMockPgClientFactory(rows: OnboardingRow[]): DbClientFactory {
  return async (_tenantId: string): Promise<DbClientLike> => ({
    query: async (sql: string, params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND idempotency_key = $2')
      ) {
        const tenantId = String(params[0]);
        const key = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.idempotency_key === key &&
            r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('INSERT INTO public.r14_f19_onboarding_progress')
      ) {
        const now = new Date().toISOString();
        const completedSteps =
          typeof params[7] === 'string'
            ? (JSON.parse(params[7]) as string[])
            : [];
        const templateConfig =
          typeof params[11] === 'string'
            ? (JSON.parse(params[11]) as Record<string, unknown>)
            : {};
        const importSummary =
          typeof params[12] === 'string'
            ? (JSON.parse(params[12]) as Record<string, unknown>)
            : {};
        const newRow: OnboardingRow = {
          id: String(params[0]),
          tenant_id: String(params[1]),
          session_name: String(params[2]),
          source_platform: String(params[3]),
          template_id:
            params[4] === null || params[4] === undefined
              ? null
              : String(params[4]),
          current_step: Number(params[5]),
          total_steps: Number(params[6]),
          completed_steps: completedSteps,
          status: String(params[8]),
          imported_records_count: Number(params[9]),
          failed_records_count: Number(params[10]),
          template_config: templateConfig,
          import_summary: importSummary,
          idempotency_key:
            params[13] === null || params[13] === undefined
              ? null
              : String(params[13]),
          request_hash: String(params[14]),
          version: 1,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        };
        rows.push(newRow);
        return { rows: [{ ...newRow }], rowCount: 1 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('AND id = $2')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const match = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
      }

      if (
        normalized.startsWith('SELECT') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const tenantId = String(params[0]);
        const limit = Number(params[1]);
        const matched = rows
          .filter((r) => r.tenant_id === tenantId && r.deleted_at === null)
          .slice()
          .reverse()
          .slice(0, limit)
          .map((r) => ({ ...r }));
        return { rows: matched, rowCount: matched.length };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f19_onboarding_progress') &&
        normalized.includes('SET deleted_at = NOW()')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId && r.id === id && r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        const now = new Date().toISOString();
        target.deleted_at = now;
        target.updated_at = now;
        return { rows: [{ id: target.id }], rowCount: 1 };
      }

      if (
        normalized.startsWith('UPDATE public.r14_f19_onboarding_progress') &&
        normalized.includes('AND version = $3')
      ) {
        const tenantId = String(params[0]);
        const id = String(params[1]);
        const expectedVersion = Number(params[2]);
        const target = rows.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }

        const setMatch = normalized.match(/SET (.+) WHERE/);
        if (setMatch && setMatch[1]) {
          const clauses = setMatch[1].split(',').map((c) => c.trim());
          for (const clause of clauses) {
            const paramMatch = clause.match(
              /^(\w+)\s*=\s*\$(\d+)(?:::jsonb)?$/
            );
            if (paramMatch && paramMatch[1] && paramMatch[2]) {
              const col = paramMatch[1];
              const paramIndex = Number(paramMatch[2]) - 1;
              const rawVal = params[paramIndex];
              if (col === 'completed_steps' && typeof rawVal === 'string') {
                target.completed_steps = JSON.parse(rawVal) as string[];
              } else if (
                (col === 'template_config' || col === 'import_summary') &&
                typeof rawVal === 'string'
              ) {
                target[col] = JSON.parse(rawVal) as Record<string, unknown>;
              } else if (col === 'template_id') {
                target.template_id =
                  rawVal === null || rawVal === undefined
                    ? null
                    : String(rawVal);
              } else if (col === 'status') {
                target.status = String(rawVal);
              } else if (
                col === 'current_step' ||
                col === 'total_steps' ||
                col === 'imported_records_count' ||
                col === 'failed_records_count'
              ) {
                target[col] = Number(rawVal);
              }
            }
          }
        }
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [{ ...target }], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in mock PG client: ${normalized}`);
    },
    release: () => undefined,
  });
}

function createMockAuthDbExecutor(
  apiKeyRecords: Map<string, Record<string, unknown>>
): AuthDbExecutor {
  return {
    query: async (_sql: string, params: unknown[] = []) => {
      const keyHash = typeof params[0] === 'string' ? params[0] : '';
      const record = apiKeyRecords.get(keyHash);
      return { rows: record ? [record] : [] };
    },
  };
}

function makeBearerToken(
  tenantId: string,
  roles: ProdRole[] = ['member']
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

describe('R14-F19 Zero-Friction Importer & Interactive Templates (prod)', () => {
  let app: Express;
  let rows: OnboardingRow[];
  let apiKeyStore: Map<string, Record<string, unknown>>;
  let resilience: TenantResilienceController;
  const readOnlyApiKey = 'sf_readonly_onboarding_importer_key_001';

  beforeEach(() => {
    rows = [];
    apiKeyStore = new Map<string, Record<string, unknown>>([
      [
        sha256Hex(readOnlyApiKey),
        {
          id: 'key-ro-f19',
          reference_id: TENANT_A,
          permissions: JSON.stringify({ readOnly: true }),
          enabled: true,
          expires_at: null,
        },
      ],
    ]);

    resilience = new TenantResilienceController({
      maxTokens: 25,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });

    const router = createF19OnboardingImporterRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });

    app = express();
    app.use(express.json());
    app.use('/api/v2/onboarding-importer', router);
    app.use(
      '/api/v2/rj_sparky_fitness/zero-friction-importer-interactive-templates',
      router
    );
  });

  it('serves /healthz on both dedicated routes with Cache-Control: no-store', async () => {
    const res1 = await request(app).get('/api/v2/onboarding-importer/healthz');
    expect(res1.status).toBe(200);
    expect(res1.headers['cache-control']).toBe('no-store');
    expect(res1.body.status).toBe('ok');
    expect(res1.body.feature).toBe('R14-F19');

    const res2 = await request(app).get(
      '/api/v2/rj_sparky_fitness/zero-friction-importer-interactive-templates/healthz'
    );
    expect(res2.status).toBe(200);
    expect(res2.body.service).toBe(
      'zero-friction-importer-interactive-templates'
    );
  });

  it('returns 401 when unauthenticated or when spoofable role headers are sent', async () => {
    const missingAuth = await request(app).get(
      '/api/v2/onboarding-importer/sessions'
    );
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.headers['cache-control']).toBe('no-store');

    const spoofedHeader = await request(app)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-actor-roles', 'owner');
    expect(spoofedHeader.status).toBe(401);
  });

  it('returns 403 for viewer role, read-only API key writes, and cross-tenant header mismatch', async () => {
    const viewerToken = makeBearerToken(TENANT_A, ['viewer']);
    const viewerWrite = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        session_name: 'MyFitnessPal Import',
        source_platform: 'myfitnesspal',
      });
    expect(viewerWrite.status).toBe(403);

    const roKeyWrite = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('x-api-key', readOnlyApiKey)
      .send({
        session_name: 'MyFitnessPal Import',
        source_platform: 'myfitnesspal',
      });
    expect(roKeyWrite.status).toBe(403);

    const roKeyRead = await request(app)
      .get('/api/v2/onboarding-importer/sessions')
      .set('x-api-key', readOnlyApiKey);
    expect(roKeyRead.status).toBe(200);

    const crossTenant = await request(app)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${makeBearerToken(TENANT_A)}`)
      .set('x-tenant-id', TENANT_B);
    expect(crossTenant.status).toBe(403);
  });

  it('returns 400 on invalid create and patch payloads', async () => {
    const token = makeBearerToken(TENANT_A);

    const badCreate = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        session_name: '',
        source_platform: 'unknown_provider',
        current_step: 6,
        total_steps: 4,
      });
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error.code).toBe('INVALID_PAYLOAD');

    const badPatch = await request(app)
      .patch('/api/v2/onboarding-importer/sessions/nonexistent-id')
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 0,
      });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.code).toBe('INVALID_PAYLOAD');
  });

  it('creates onboarding sessions with CloudEvents 1.0, idempotent replay, and conflict detection', async () => {
    const token = makeBearerToken(TENANT_A);

    const payload = {
      session_name: 'MFP Nutrition & Macro Import',
      source_platform: 'myfitnesspal',
      template_id: 'tpl-lean-recomp-4day',
      current_step: 1,
      total_steps: 4,
      completed_steps: ['connect_source'],
      imported_records_count: 120,
      template_config: { split: 'upper_lower', mealsPerDay: 4 },
      import_summary: { diaryDays: 30 },
    };

    const created = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f19-001')
      .send(payload);

    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body.idempotentReplay).toBe(false);
    expect(created.body.data.status).toBe('in_progress');
    expect(created.body.data.version).toBe(1);
    expect(created.body.event.specversion).toBe('1.0');
    expect(created.body.event.type).toBe(
      'com.vitatalent.r14.zero_friction_importer_interactive_templates.v1'
    );

    const replay = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f19-001')
      .send(payload);

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.data.id).toBe(created.body.data.id);
    expect(rows.length).toBe(1);

    const conflict = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-f19-001')
      .send({
        ...payload,
        session_name: 'Different Payload Same Key',
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('enforces optimistic locking on step progression (409 on stale version, 200 on matching version)', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        session_name: 'Garmin + Strength Template Setup',
        source_platform: 'garmin',
        template_id: 'tpl-hybrid-athlete',
        current_step: 1,
        total_steps: 4,
      });
    const id = String(created.body.data.id);

    const stalePatch = await request(app)
      .patch(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 99,
        current_step: 2,
      });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('VERSION_CONFLICT');
    expect(stalePatch.body.current_version).toBe(1);

    const okPatch = await request(app)
      .patch(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_version: 1,
        current_step: 3,
        completed_steps: ['connect_source', 'map_fields', 'select_template'],
        imported_records_count: 245,
        status: 'importing',
      });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.data.version).toBe(2);
    expect(okPatch.body.data.current_step).toBe(3);
    expect(okPatch.body.data.imported_records_count).toBe(245);
    expect(okPatch.body.data.status).toBe('importing');
  });

  it('soft-deletes sessions and prevents resurrection (404 on subsequent reads/updates/deletes)', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        session_name: 'CSV Quick Import',
        source_platform: 'csv_upload',
      });
    const id = String(created.body.data.id);

    const delRes = await request(app)
      .delete(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const getAfter = await request(app)
      .get(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getAfter.status).toBe(404);

    const patchAfter = await request(app)
      .patch(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expected_version: 1, current_step: 2 });
    expect(patchAfter.status).toBe(404);

    const delAgain = await request(app)
      .delete(`/api/v2/onboarding-importer/sessions/${id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delAgain.status).toBe(404);
  });

  it('enforces per-tenant 429 rate limiting without impacting other tenants', async () => {
    const tightResilience = new TenantResilienceController({
      maxTokens: 2,
      refillPerSec: 0,
      failureThreshold: 3,
      windowMs: 30_000,
    });
    const tightRouter = createF19OnboardingImporterRouter({
      clientFactory: createMockPgClientFactory(rows),
      resilience: tightResilience,
      authOptions: {
        dbExecutor: createMockAuthDbExecutor(apiKeyStore),
        signingSecret: TEST_SIGNING_SECRET,
      },
    });
    const tightApp = express();
    tightApp.use(express.json());
    tightApp.use('/api/v2/onboarding-importer', tightRouter);

    const tokenA = makeBearerToken(TENANT_A);
    const tokenB = makeBearerToken(TENANT_B);

    const r1 = await request(tightApp)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r1.status).toBe(200);

    const r2 = await request(tightApp)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r2.status).toBe(200);

    const r3 = await request(tightApp)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');

    const rOtherTenant = await request(tightApp)
      .get('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(rOtherTenant.status).toBe(200);
  });

  it('streams session state and CloudEvent via SSE on GET /sessions/:id/stream', async () => {
    const token = makeBearerToken(TENANT_A);

    const created = await request(app)
      .post('/api/v2/onboarding-importer/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        session_name: 'Template Starter SSE Check',
        source_platform: 'template_starter',
        template_id: 'tpl-5k-beginner',
      });
    const id = String(created.body.data.id);

    const sseRes = await request(app)
      .get(`/api/v2/onboarding-importer/sessions/${id}/stream`)
      .set('Authorization', `Bearer ${token}`);

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toBe('no-store');
    expect(sseRes.text).toContain('event: session.state');
    expect(sseRes.text).toContain('event: session.cloudevent');
    expect(sseRes.text).toContain(
      'com.vitatalent.r14.zero_friction_importer_interactive_templates.v1'
    );
  });
});
