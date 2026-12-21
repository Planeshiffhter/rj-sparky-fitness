import { randomUUID } from 'node:crypto';
import type {
  DbClientFactory,
  DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type McpApprovalStatus =
  'not_required' | 'pending_approval' | 'approved' | 'rejected';

export type McpExecutionStatus =
  'queued' | 'awaiting_approval' | 'completed' | 'rejected' | 'failed';

export interface McpToolInvocationRecord {
  id: string;
  tenant_id: string;
  actor_id: string;
  tool_name: string;
  tool_version: string;
  schema_hash: string;
  input_payload: Record<string, unknown>;
  output_payload: Record<string, unknown> | null;
  approval_status: McpApprovalStatus;
  execution_status: McpExecutionStatus;
  requires_human_approval: boolean;
  approved_by: string | null;
  approval_reason: string | null;
  idempotency_key: string | null;
  request_hash: string;
  cloud_event_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateMcpInvocationInput {
  tenantId: string;
  actorId: string;
  toolName: string;
  toolVersion: string;
  schemaHash: string;
  inputPayload: Record<string, unknown>;
  outputPayload?: Record<string, unknown> | null;
  requiresHumanApproval: boolean;
  approvalStatus: McpApprovalStatus;
  executionStatus: McpExecutionStatus;
  idempotencyKey?: string | null;
  requestHash: string;
  cloudEventId: string;
}

export interface CreateOrReplayResult {
  record: McpToolInvocationRecord;
  replayed: boolean;
}

export interface UpdateMcpInvocationInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  approvalStatus?: McpApprovalStatus;
  executionStatus?: McpExecutionStatus;
  approvedBy?: string | null;
  approvalReason?: string | null;
  outputPayload?: Record<string, unknown> | null;
}

const SELECT_COLUMNS = `
  id,
  tenant_id,
  actor_id,
  tool_name,
  tool_version,
  schema_hash,
  input_payload,
  output_payload,
  approval_status,
  execution_status,
  requires_human_approval,
  approved_by,
  approval_reason,
  idempotency_key,
  request_hash,
  cloud_event_id,
  version,
  created_at,
  updated_at,
  deleted_at
`;

const defaultDbClientFactory: DbClientFactory = async (
  tenantId: string
): Promise<DbClientLike> => {
  const client = (await getClient(tenantId)) as DbClientLike;
  return client;
};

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

function asJsonRecord(value: unknown): Record<string, unknown> {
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
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asNullableJsonRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null;
  }
  return asJsonRecord(value);
}

function mapRowToRecord(row: Record<string, unknown>): McpToolInvocationRecord {
  return {
    id: String(row.id ?? ''),
    tenant_id: String(row.tenant_id ?? ''),
    actor_id: String(row.actor_id ?? ''),
    tool_name: String(row.tool_name ?? ''),
    tool_version: String(row.tool_version ?? ''),
    schema_hash: String(row.schema_hash ?? ''),
    input_payload: asJsonRecord(row.input_payload),
    output_payload: asNullableJsonRecord(row.output_payload),
    approval_status: (typeof row.approval_status === 'string'
      ? row.approval_status
      : 'not_required') as McpApprovalStatus,
    execution_status: (typeof row.execution_status === 'string'
      ? row.execution_status
      : 'queued') as McpExecutionStatus,
    requires_human_approval: Boolean(row.requires_human_approval),
    approved_by: typeof row.approved_by === 'string' ? row.approved_by : null,
    approval_reason:
      typeof row.approval_reason === 'string' ? row.approval_reason : null,
    idempotency_key:
      typeof row.idempotency_key === 'string' ? row.idempotency_key : null,
    request_hash: String(row.request_hash ?? ''),
    cloud_event_id: String(row.cloud_event_id ?? ''),
    version:
      typeof row.version === 'number'
        ? row.version
        : Number.parseInt(String(row.version ?? '1'), 10) || 1,
    created_at: asIsoString(row.created_at),
    updated_at: asIsoString(row.updated_at),
    deleted_at: asNullableIsoString(row.deleted_at),
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    return (err as { code?: unknown }).code === '23505';
  }
  return false;
}

export class F12McpContractRepository {
  private readonly getDbClient: DbClientFactory;

  public constructor(clientFactory: DbClientFactory = defaultDbClientFactory) {
    this.getDbClient = clientFactory;
  }

  public async createOrReplayInvocation(
    input: CreateMcpInvocationInput
  ): Promise<CreateOrReplayResult> {
    const client = await this.getDbClient(input.tenantId);
    try {
      const normalizedKey =
        typeof input.idempotencyKey === 'string' &&
        input.idempotencyKey.trim().length > 0
          ? input.idempotencyKey.trim()
          : null;

      if (normalizedKey) {
        const existing = await client.query(
          `
          SELECT ${SELECT_COLUMNS}
          FROM public.r14_f12_mcp_tool_invocations
          WHERE tenant_id = $1
            AND idempotency_key = $2
            AND deleted_at IS NULL
          LIMIT 1
          `,
          [input.tenantId, normalizedKey]
        );
        if (existing.rows.length > 0 && existing.rows[0]) {
          return {
            record: mapRowToRecord(existing.rows[0]),
            replayed: true,
          };
        }
      }

      const id = randomUUID();
      try {
        const inserted = await client.query(
          `
          INSERT INTO public.r14_f12_mcp_tool_invocations (
            id,
            tenant_id,
            actor_id,
            tool_name,
            tool_version,
            schema_hash,
            input_payload,
            output_payload,
            approval_status,
            execution_status,
            requires_human_approval,
            approved_by,
            approval_reason,
            idempotency_key,
            request_hash,
            cloud_event_id,
            version,
            created_at,
            updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb,
            $9, $10, $11, NULL, NULL, $12, $13, $14, 1, NOW(), NOW()
          )
          RETURNING ${SELECT_COLUMNS}
          `,
          [
            id,
            input.tenantId,
            input.actorId,
            input.toolName,
            input.toolVersion,
            input.schemaHash,
            JSON.stringify(input.inputPayload),
            input.outputPayload ? JSON.stringify(input.outputPayload) : null,
            input.approvalStatus,
            input.executionStatus,
            input.requiresHumanApproval,
            normalizedKey,
            input.requestHash,
            input.cloudEventId,
          ]
        );

        const row = inserted.rows[0];
        if (!row) {
          throw new Error('Failed to insert MCP tool invocation record.');
        }

        return {
          record: mapRowToRecord(row),
          replayed: false,
        };
      } catch (err: unknown) {
        if (normalizedKey && isPgUniqueViolation(err)) {
          const replay = await client.query(
            `
            SELECT ${SELECT_COLUMNS}
            FROM public.r14_f12_mcp_tool_invocations
            WHERE tenant_id = $1
              AND idempotency_key = $2
              AND deleted_at IS NULL
            LIMIT 1
            `,
            [input.tenantId, normalizedKey]
          );
          if (replay.rows.length > 0 && replay.rows[0]) {
            return {
              record: mapRowToRecord(replay.rows[0]),
              replayed: true,
            };
          }
        }
        throw err;
      }
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<McpToolInvocationRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
    const client = await this.getDbClient(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f12_mcp_tool_invocations
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return result.rows.map(mapRowToRecord);
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<McpToolInvocationRecord | null> {
    const client = await this.getDbClient(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f12_mcp_tool_invocations
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [tenantId, id]
      );
      const row = result.rows[0];
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateMcpInvocationInput
  ): Promise<McpToolInvocationRecord | null> {
    const client = await this.getDbClient(input.tenantId);
    try {
      const result = await client.query(
        `
        UPDATE public.r14_f12_mcp_tool_invocations
        SET
          approval_status = COALESCE($4, approval_status),
          execution_status = COALESCE($5, execution_status),
          approved_by = COALESCE($6, approved_by),
          approval_reason = COALESCE($7, approval_reason),
          output_payload = COALESCE($8::jsonb, output_payload),
          version = version + 1,
          updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
        `,
        [
          input.tenantId,
          input.id,
          input.expectedVersion,
          input.approvalStatus ?? null,
          input.executionStatus ?? null,
          input.approvedBy ?? null,
          input.approvalReason ?? null,
          input.outputPayload ? JSON.stringify(input.outputPayload) : null,
        ]
      );
      const row = result.rows[0];
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.getDbClient(tenantId);
    try {
      const result = await client.query(
        `
        UPDATE public.r14_f12_mcp_tool_invocations
        SET
          deleted_at = NOW(),
          updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        RETURNING id
        `,
        [tenantId, id]
      );
      return result.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
