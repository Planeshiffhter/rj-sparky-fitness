import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
  isAcyclicDag,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F40_BOOTSTRAP_SLA_MS = 500;

export const F40_ALLOWED_REPOS = new Set([
  'R04',
  'R06',
  'R14',
  'R18',
  'R19',
  'R27',
  'R28',
  'R33',
  'R34',
  'R37',
  'R39',
]);

export type F40PlatformTrack = 'standalone_only' | 'integrated' | 'hybrid';

export type F40BindingStatus =
  'integrated' | 'standalone' | 'sla_breach' | 'halted' | 'deleted';

export interface PlatformWorkflowStep {
  id: string;
  depends_on?: string[];
  action: string;
}

export interface F40PlatformIntegrationBindingRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  platform_track: F40PlatformTrack;
  sdk_version: string;
  participating_repos_json: string[];
  workflow_steps_json: PlatformWorkflowStep[];
  standalone_guaranteed: boolean;
  bootstrap_ms: number;
  contract_digest: string;
  status: F40BindingStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePlatformIntegrationBindingInput {
  tenantId: string;
  idempotencyKey: string;
  platformTrack: F40PlatformTrack;
  sdkVersion: string;
  participatingRepos: string[];
  workflowSteps: PlatformWorkflowStep[];
  standaloneGuaranteed: boolean;
  bootstrapMs: number;
  payloadJson: Record<string, unknown>;
}

export interface UpdatePlatformIntegrationBindingInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  platformTrack?: F40PlatformTrack;
  sdkVersion?: string;
  participatingRepos?: string[];
  workflowSteps?: PlatformWorkflowStep[];
  standaloneGuaranteed?: boolean;
  bootstrapMs?: number;
  status?: Exclude<F40BindingStatus, 'deleted'>;
}

export function validateParticipatingRepos(repos: string[]): string[] {
  return repos.filter((repo) => !F40_ALLOWED_REPOS.has(repo));
}

export function validateWorkflowStepsAcyclic(
  steps: PlatformWorkflowStep[]
): boolean {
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

export function isBootstrapSlaMet(bootstrapMs: number): boolean {
  return bootstrapMs < F40_BOOTSTRAP_SLA_MS;
}

export function computeContractDigest(
  tenantId: string,
  platformTrack: F40PlatformTrack,
  sdkVersion: string,
  participatingRepos: string[],
  workflowSteps: PlatformWorkflowStep[],
  standaloneGuaranteed: boolean
): string {
  return computeSha256Hex({
    tenantId,
    platformTrack,
    sdkVersion,
    participatingRepos,
    workflowSteps,
    standaloneGuaranteed,
  });
}

function resolveBindingStatus(
  slaMet: boolean,
  platformTrack: F40PlatformTrack
): F40BindingStatus {
  if (!slaMet) return 'sla_breach';
  return platformTrack === 'standalone_only' ? 'standalone' : 'integrated';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F40PlatformIntegrationRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(
    input: CreatePlatformIntegrationBindingInput
  ): Promise<{
    item: F40PlatformIntegrationBindingRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_platform_integration_bindings_f40
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing
          .rows[0] as unknown as F40PlatformIntegrationBindingRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: isBootstrapSlaMet(row.bootstrap_ms),
        };
      }

      const slaMet = isBootstrapSlaMet(input.bootstrapMs);
      const status = resolveBindingStatus(slaMet, input.platformTrack);
      const contractDigest = computeContractDigest(
        input.tenantId,
        input.platformTrack,
        input.sdkVersion,
        input.participatingRepos,
        input.workflowSteps,
        input.standaloneGuaranteed
      );
      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        platformTrack: input.platformTrack,
        sdkVersion: input.sdkVersion,
        participatingRepos: input.participatingRepos,
        standaloneGuaranteed: input.standaloneGuaranteed,
        bootstrapMs: input.bootstrapMs,
        contractDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_platform_integration_bindings_f40 (
           tenant_id, idempotency_key, platform_track, sdk_version,
           participating_repos_json, workflow_steps_json, standalone_guaranteed,
           bootstrap_ms, contract_digest, status,
           version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.platformTrack,
          input.sdkVersion,
          JSON.stringify(input.participatingRepos),
          JSON.stringify(input.workflowSteps),
          input.standaloneGuaranteed,
          input.bootstrapMs,
          contractDigest,
          status,
          JSON.stringify(input.payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F40PlatformIntegrationBindingRow,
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
  ): Promise<F40PlatformIntegrationBindingRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_platform_integration_bindings_f40
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F40PlatformIntegrationBindingRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F40PlatformIntegrationBindingRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_platform_integration_bindings_f40
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F40PlatformIntegrationBindingRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdatePlatformIntegrationBindingInput
  ): Promise<F40PlatformIntegrationBindingRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const nextStatus =
        input.status ??
        (input.bootstrapMs !== undefined
          ? resolveBindingStatus(
              isBootstrapSlaMet(input.bootstrapMs),
              input.platformTrack ?? 'integrated'
            )
          : undefined);

      const contractDigest =
        input.platformTrack !== undefined ||
        input.sdkVersion !== undefined ||
        input.participatingRepos !== undefined ||
        input.workflowSteps !== undefined ||
        input.standaloneGuaranteed !== undefined
          ? computeSha256Hex({
              tenantId: input.tenantId,
              id: input.id,
              platformTrack: input.platformTrack ?? null,
              sdkVersion: input.sdkVersion ?? null,
              participatingRepos: input.participatingRepos ?? null,
              workflowSteps: input.workflowSteps ?? null,
              standaloneGuaranteed: input.standaloneGuaranteed ?? null,
            })
          : null;

      const auditChecksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        platformTrack: input.platformTrack ?? null,
        sdkVersion: input.sdkVersion ?? null,
        participatingRepos: input.participatingRepos ?? null,
        workflowSteps: input.workflowSteps ?? null,
        standaloneGuaranteed: input.standaloneGuaranteed ?? null,
        bootstrapMs: input.bootstrapMs ?? null,
        contractDigest,
        status: nextStatus ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_platform_integration_bindings_f40
         SET platform_track = COALESCE($4, platform_track),
             sdk_version = COALESCE($5, sdk_version),
             participating_repos_json = COALESCE($6::jsonb, participating_repos_json),
             workflow_steps_json = COALESCE($7::jsonb, workflow_steps_json),
             standalone_guaranteed = COALESCE($8, standalone_guaranteed),
             bootstrap_ms = COALESCE($9, bootstrap_ms),
             contract_digest = COALESCE($10, contract_digest),
             status = COALESCE($11, status),
             audit_checksum = $12,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.platformTrack ?? null,
          input.sdkVersion ?? null,
          input.participatingRepos !== undefined
            ? JSON.stringify(input.participatingRepos)
            : null,
          input.workflowSteps !== undefined
            ? JSON.stringify(input.workflowSteps)
            : null,
          input.standaloneGuaranteed ?? null,
          input.bootstrapMs ?? null,
          contractDigest,
          nextStatus ?? null,
          auditChecksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F40PlatformIntegrationBindingRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_platform_integration_bindings_f40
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
