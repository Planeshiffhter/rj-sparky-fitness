import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F80_EXEC_LATENCY_SLA_MS = 2500;

export type F80ToolAction =
  | 'sync_garmin_biometrics'
  | 'log_meal_photo_macros'
  | 'trigger_ha_wellness_scene'
  | 'adapt_training_block'
  | 'export_clinician_summary';

export type F80ExecStatus = 'executed' | 'sla_breach' | 'blocked' | 'deleted';

export interface F80AutonomousNlExecRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  tool_action: F80ToolAction;
  natural_language_intent: string;
  r38_private_model_routed: boolean;
  r03_durable_cron_enabled: boolean;
  execution_latency_ms: number;
  exec_digest: string;
  execution_hmac: string;
  status: F80ExecStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAutonomousNlExecInput {
  tenantId: string;
  idempotencyKey: string;
  toolAction: F80ToolAction;
  naturalLanguageIntent: string;
  r38PrivateModelRouted: boolean;
  r03DurableCronEnabled: boolean;
  executionLatencyMs: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateAutonomousNlExecInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  executionLatencyMs?: number;
  r03DurableCronEnabled?: boolean;
  status?: 'executed' | 'sla_breach' | 'blocked';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F80AutonomousNlExecRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateAutonomousNlExecInput): Promise<{
    item: F80AutonomousNlExecRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_nl_exec_f80
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F80AutonomousNlExecRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.execution_latency_ms) <= F80_EXEC_LATENCY_SLA_MS,
        };
      }

      const slaMet = input.executionLatencyMs <= F80_EXEC_LATENCY_SLA_MS;
      const status: F80ExecStatus = slaMet ? 'executed' : 'sla_breach';
      const execDigest = computeSha256Hex({
        tenantId: input.tenantId,
        toolAction: input.toolAction,
        naturalLanguageIntent: input.naturalLanguageIntent,
        r38PrivateModelRouted: input.r38PrivateModelRouted,
        r03DurableCronEnabled: input.r03DurableCronEnabled,
      });
      const executionHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${execDigest}:${input.toolAction}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        execDigest,
        executionHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_autonomous_nl_exec_f80 (
           tenant_id, idempotency_key, tool_action, natural_language_intent,
           r38_private_model_routed, r03_durable_cron_enabled,
           execution_latency_ms, exec_digest, execution_hmac, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.toolAction,
          input.naturalLanguageIntent,
          input.r38PrivateModelRouted,
          input.r03DurableCronEnabled,
          input.executionLatencyMs,
          execDigest,
          executionHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F80AutonomousNlExecRow,
        idempotentReplay: false,
        slaMet,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F80AutonomousNlExecRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_nl_exec_f80
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F80AutonomousNlExecRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F80AutonomousNlExecRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_nl_exec_f80
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F80AutonomousNlExecRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateAutonomousNlExecInput
  ): Promise<F80AutonomousNlExecRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        executionLatencyMs: input.executionLatencyMs ?? null,
        r03DurableCronEnabled: input.r03DurableCronEnabled ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_autonomous_nl_exec_f80
         SET execution_latency_ms = COALESCE($4, execution_latency_ms),
             r03_durable_cron_enabled = COALESCE($5, r03_durable_cron_enabled),
             status = COALESCE($6, status),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.executionLatencyMs ?? null,
          input.r03DurableCronEnabled ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F80AutonomousNlExecRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_autonomous_nl_exec_f80
         SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         RETURNING id`,
        [id, tenantId]
      );
      return res.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
