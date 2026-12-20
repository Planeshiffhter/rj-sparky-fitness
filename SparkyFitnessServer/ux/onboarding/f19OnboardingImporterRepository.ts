import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type ImportSourcePlatform =
  | 'myfitnesspal'
  | 'cronometer'
  | 'loseit'
  | 'garmin'
  | 'strava'
  | 'apple_health'
  | 'csv_upload'
  | 'template_starter';

export type OnboardingSessionStatus =
  | 'not_started'
  | 'in_progress'
  | 'importing'
  | 'completed'
  | 'skipped'
  | 'failed';

export interface OnboardingProgressRecord {
  id: string;
  tenant_id: string;
  session_name: string;
  source_platform: ImportSourcePlatform;
  template_id: string | null;
  current_step: number;
  total_steps: number;
  completed_steps: string[];
  status: OnboardingSessionStatus;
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

export interface CreateOnboardingSessionInput {
  tenantId: string;
  sessionName: string;
  sourcePlatform?: ImportSourcePlatform;
  templateId?: string | null;
  currentStep?: number;
  totalSteps?: number;
  completedSteps?: string[];
  status?: OnboardingSessionStatus;
  importedRecordsCount?: number;
  failedRecordsCount?: number;
  templateConfig?: Record<string, unknown>;
  importSummary?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

export interface UpdateOnboardingSessionInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  templateId?: string | null;
  currentStep?: number;
  totalSteps?: number;
  completedSteps?: string[];
  status?: OnboardingSessionStatus;
  importedRecordsCount?: number;
  failedRecordsCount?: number;
  templateConfig?: Record<string, unknown>;
  importSummary?: Record<string, unknown>;
}

export interface CreateOrReplaySessionResult {
  record: OnboardingProgressRecord;
  replayed: boolean;
}

export class IdempotencyConflictError extends Error {
  public readonly code = 'IDEMPOTENCY_CONFLICT';

  public constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

const VALID_PLATFORMS = new Set<ImportSourcePlatform>([
  'myfitnesspal',
  'cronometer',
  'loseit',
  'garmin',
  'strava',
  'apple_health',
  'csv_upload',
  'template_starter',
]);

const VALID_STATUSES = new Set<OnboardingSessionStatus>([
  'not_started',
  'in_progress',
  'importing',
  'completed',
  'skipped',
  'failed',
]);

const ONBOARDING_COLUMNS = `
  id,
  tenant_id,
  session_name,
  source_platform,
  template_id,
  current_step,
  total_steps,
  completed_steps,
  status,
  imported_records_count,
  failed_records_count,
  template_config,
  import_summary,
  idempotency_key,
  request_hash,
  version,
  created_at,
  updated_at,
  deleted_at
`;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function asNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is string => typeof item === 'string'
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

function asPlatform(value: unknown): ImportSourcePlatform {
  if (
    typeof value === 'string' &&
    VALID_PLATFORMS.has(value as ImportSourcePlatform)
  ) {
    return value as ImportSourcePlatform;
  }
  return 'template_starter';
}

function asStatus(value: unknown): OnboardingSessionStatus {
  if (
    typeof value === 'string' &&
    VALID_STATUSES.has(value as OnboardingSessionStatus)
  ) {
    return value as OnboardingSessionStatus;
  }
  return 'in_progress';
}

function mapOnboardingRow(
  row: Record<string, unknown>
): OnboardingProgressRecord {
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    session_name: asString(row.session_name),
    source_platform: asPlatform(row.source_platform),
    template_id: asNullableString(row.template_id),
    current_step: asNumber(row.current_step, 1),
    total_steps: asNumber(row.total_steps, 4),
    completed_steps: asStringArray(row.completed_steps),
    status: asStatus(row.status),
    imported_records_count: asNumber(row.imported_records_count, 0),
    failed_records_count: asNumber(row.failed_records_count, 0),
    template_config: asRecord(row.template_config),
    import_summary: asRecord(row.import_summary),
    idempotency_key: asNullableString(row.idempotency_key),
    request_hash: asString(row.request_hash),
    version: asNumber(row.version, 1),
    created_at: asIsoString(row.created_at),
    updated_at: asIsoString(row.updated_at),
    deleted_at: asNullableIsoString(row.deleted_at),
  };
}

export class F19OnboardingImporterRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  private async withClient<T>(
    tenantId: string,
    fn: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await fn(client);
    } finally {
      client.release?.();
    }
  }

  public async createOrReplaySession(
    input: CreateOnboardingSessionInput
  ): Promise<CreateOrReplaySessionResult> {
    const sourcePlatform: ImportSourcePlatform =
      input.sourcePlatform ?? 'template_starter';
    const templateId =
      input.templateId && input.templateId.trim().length > 0
        ? input.templateId.trim()
        : null;
    const totalSteps = input.totalSteps ?? 4;
    const currentStep = Math.min(input.currentStep ?? 1, totalSteps);
    const completedSteps = input.completedSteps ?? [];
    const importedRecordsCount = input.importedRecordsCount ?? 0;
    const failedRecordsCount = input.failedRecordsCount ?? 0;
    const templateConfig = input.templateConfig ?? {};
    const importSummary = input.importSummary ?? {};
    const derivedStatus: OnboardingSessionStatus =
      input.status === 'failed' || input.status === 'skipped'
        ? input.status
        : completedSteps.length >= totalSteps
          ? 'completed'
          : (input.status ?? 'in_progress');
    const normalizedIdempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const requestHash = computeSha256Hex({
      tenantId: input.tenantId,
      sessionName: input.sessionName,
      sourcePlatform,
      templateId,
      currentStep,
      totalSteps,
      completedSteps,
      status: derivedStatus,
      importedRecordsCount,
      failedRecordsCount,
      templateConfig,
      importSummary,
    });

    return this.withClient(input.tenantId, async (client) => {
      if (normalizedIdempotencyKey) {
        const existingResult = await client.query(
          `
            SELECT ${ONBOARDING_COLUMNS}
            FROM public.r14_f19_onboarding_progress
            WHERE tenant_id = $1
              AND idempotency_key = $2
              AND deleted_at IS NULL
            LIMIT 1
          `,
          [input.tenantId, normalizedIdempotencyKey]
        );
        const existingRow = existingResult.rows[0];
        if (existingRow) {
          const existingRecord = mapOnboardingRow(existingRow);
          if (
            existingRecord.request_hash &&
            existingRecord.request_hash !== requestHash
          ) {
            throw new IdempotencyConflictError(
              'Idempotency-Key already used with a different onboarding session payload.'
            );
          }
          return { record: existingRecord, replayed: true };
        }
      }

      const id = randomUUID();
      const insertedResult = await client.query(
        `
          INSERT INTO public.r14_f19_onboarding_progress (
            id,
            tenant_id,
            session_name,
            source_platform,
            template_id,
            current_step,
            total_steps,
            completed_steps,
            status,
            imported_records_count,
            failed_records_count,
            template_config,
            import_summary,
            idempotency_key,
            request_hash,
            version,
            created_at,
            updated_at,
            deleted_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10,
            $11, $12::jsonb, $13::jsonb, $14, $15, 1, NOW(), NOW(), NULL
          )
          RETURNING ${ONBOARDING_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.sessionName,
          sourcePlatform,
          templateId,
          currentStep,
          totalSteps,
          JSON.stringify(completedSteps),
          derivedStatus,
          importedRecordsCount,
          failedRecordsCount,
          JSON.stringify(templateConfig),
          JSON.stringify(importSummary),
          normalizedIdempotencyKey,
          requestHash,
        ]
      );

      const insertedRow = insertedResult.rows[0];
      if (!insertedRow) {
        throw new Error('Failed to persist onboarding importer session.');
      }
      return { record: mapOnboardingRow(insertedRow), replayed: false };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<OnboardingProgressRecord[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${ONBOARDING_COLUMNS}
          FROM public.r14_f19_onboarding_progress
          WHERE tenant_id = $1
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return result.rows.map(mapOnboardingRow);
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<OnboardingProgressRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          SELECT ${ONBOARDING_COLUMNS}
          FROM public.r14_f19_onboarding_progress
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          LIMIT 1
        `,
        [tenantId, id]
      );
      const row = result.rows[0];
      return row ? mapOnboardingRow(row) : null;
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateOnboardingSessionInput
  ): Promise<OnboardingProgressRecord | null> {
    const assignments: string[] = [];
    const params: unknown[] = [input.tenantId, input.id, input.expectedVersion];

    const pushParam = (columnExpr: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${columnExpr} = $${params.length}`);
    };

    const pushJsonParam = (columnExpr: string, value: unknown): void => {
      params.push(JSON.stringify(value));
      assignments.push(`${columnExpr} = $${params.length}::jsonb`);
    };

    if (input.templateId !== undefined) {
      pushParam('template_id', input.templateId);
    }
    if (input.currentStep !== undefined) {
      pushParam('current_step', input.currentStep);
    }
    if (input.totalSteps !== undefined) {
      pushParam('total_steps', input.totalSteps);
    }
    if (input.completedSteps !== undefined) {
      pushJsonParam('completed_steps', input.completedSteps);
    }
    if (input.status !== undefined) {
      pushParam('status', input.status);
    }
    if (input.importedRecordsCount !== undefined) {
      pushParam('imported_records_count', input.importedRecordsCount);
    }
    if (input.failedRecordsCount !== undefined) {
      pushParam('failed_records_count', input.failedRecordsCount);
    }
    if (input.templateConfig !== undefined) {
      pushJsonParam('template_config', input.templateConfig);
    }
    if (input.importSummary !== undefined) {
      pushJsonParam('import_summary', input.importSummary);
    }

    if (assignments.length === 0) {
      return null;
    }

    assignments.push('version = version + 1');
    assignments.push('updated_at = NOW()');

    return this.withClient(input.tenantId, async (client) => {
      const result = await client.query(
        `
          UPDATE public.r14_f19_onboarding_progress
          SET ${assignments.join(', ')}
          WHERE tenant_id = $1
            AND id = $2
            AND version = $3
            AND deleted_at IS NULL
          RETURNING ${ONBOARDING_COLUMNS}
        `,
        params
      );
      const row = result.rows[0];
      return row ? mapOnboardingRow(row) : null;
    });
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    return this.withClient(tenantId, async (client) => {
      const result = await client.query(
        `
          UPDATE public.r14_f19_onboarding_progress
          SET deleted_at = NOW(),
              updated_at = NOW()
          WHERE tenant_id = $1
            AND id = $2
            AND deleted_at IS NULL
          RETURNING id
        `,
        [tenantId, id]
      );
      return result.rows.length > 0;
    });
  }
}
