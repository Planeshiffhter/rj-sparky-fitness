import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
  isAcyclicDag,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const AGENT_SPINUP_SLA_MS = 1500;
export const MAX_AGENT_STEPS_LIMIT = 25;

export type F35AgentRunStatus =
  'ready' | 'completed' | 'sla_breach' | 'halted' | 'deleted';

export interface AgentPlanStep {
  id: string;
  depends_on?: string[];
  action: string;
}

export interface F35AutonomousAgentRunRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  plan_key: string;
  max_steps: number;
  steps_json: AgentPlanStep[];
  plan_digest: string;
  spinup_ms: number;
  status: F35AgentRunStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAgentRunInput {
  tenantId: string;
  idempotencyKey: string;
  planKey: string;
  maxSteps: number;
  steps: AgentPlanStep[];
  spinupMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdateAgentRunInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  maxSteps?: number;
  steps?: AgentPlanStep[];
  spinupMs?: number;
  status?: Exclude<F35AgentRunStatus, 'deleted'>;
}

export function validatePlanAcyclic(steps: AgentPlanStep[]): boolean {
  const nodeSet = new Set<string>();
  const edges: Array<{ from: string; to: string }> = [];
  for (const step of steps) {
    nodeSet.add(step.id);
    for (const dep of step.depends_on ?? []) {
      nodeSet.add(dep);
      edges.push({ from: dep, to: step.id });
    }
  }
  return isAcyclicDag(Array.from(nodeSet), edges);
}

export function isWithinStepBudget(
  steps: AgentPlanStep[],
  maxSteps: number
): boolean {
  return steps.length <= maxSteps;
}

export function isAgentSpinupSlaMet(spinupMs: number): boolean {
  return spinupMs < AGENT_SPINUP_SLA_MS;
}

export function computePlanDigest(
  tenantId: string,
  planKey: string,
  maxSteps: number,
  steps: AgentPlanStep[]
): string {
  return computeSha256Hex({
    tenantId,
    planKey,
    maxSteps,
    steps,
  });
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F35AutonomousAgentRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateAgentRunInput): Promise<{
    item: F35AutonomousAgentRunRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_agent_runs_f35
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F35AutonomousAgentRunRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isAgentSpinupSlaMet(row.spinup_ms),
        };
      }

      const slaMet = isAgentSpinupSlaMet(input.spinupMs);
      const status: F35AgentRunStatus = slaMet ? 'ready' : 'sla_breach';
      const planDigest = computePlanDigest(
        input.tenantId,
        input.planKey,
        input.maxSteps,
        input.steps
      );
      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        planKey: input.planKey,
        maxSteps: input.maxSteps,
        planDigest,
        spinupMs: input.spinupMs,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_autonomous_agent_runs_f35 (
           tenant_id, idempotency_key, plan_key, max_steps,
           steps_json, plan_digest, spinup_ms, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.planKey,
          input.maxSteps,
          JSON.stringify(input.steps),
          planDigest,
          input.spinupMs,
          status,
          JSON.stringify(input.payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F35AutonomousAgentRunRow,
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
  ): Promise<F35AutonomousAgentRunRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_agent_runs_f35
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F35AutonomousAgentRunRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F35AutonomousAgentRunRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_autonomous_agent_runs_f35
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F35AutonomousAgentRunRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateAgentRunInput
  ): Promise<F35AutonomousAgentRunRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const nextStatus =
        input.status ??
        (input.spinupMs !== undefined
          ? isAgentSpinupSlaMet(input.spinupMs)
            ? 'ready'
            : 'sla_breach'
          : undefined);

      const planDigest =
        input.steps !== undefined
          ? computeSha256Hex({
              tenantId: input.tenantId,
              id: input.id,
              maxSteps: input.maxSteps ?? null,
              steps: input.steps,
            })
          : null;

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        maxSteps: input.maxSteps ?? null,
        steps: input.steps ?? null,
        planDigest,
        spinupMs: input.spinupMs ?? null,
        status: nextStatus ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_autonomous_agent_runs_f35
         SET max_steps = COALESCE($4, max_steps),
             steps_json = COALESCE($5::jsonb, steps_json),
             plan_digest = COALESCE($6, plan_digest),
             spinup_ms = COALESCE($7, spinup_ms),
             status = COALESCE($8, status),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.maxSteps ?? null,
          input.steps !== undefined ? JSON.stringify(input.steps) : null,
          planDigest,
          input.spinupMs ?? null,
          nextStatus ?? null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F35AutonomousAgentRunRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_autonomous_agent_runs_f35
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
