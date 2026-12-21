import { createHmac, randomBytes } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type F60PodStatus = 'active' | 'sla_breach' | 'paused' | 'deleted';

export const F60_MIN_MEMBER_COUNT = 1;
export const F60_MAX_MEMBER_COUNT = 4;
export const F60_MIN_AVG_MEMBERS_PER_POD_SLA = 2.8;

export interface F60FamilyPodPlanRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  pod_name: string;
  member_count: number;
  avg_members_per_pod: number;
  hide_weight_default: boolean;
  per_metric_acl_enabled: boolean;
  pod_acl_digest: string;
  pod_acl_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateFamilyPodPlanInput {
  tenantId: string;
  idempotencyKey: string;
  podName: string;
  memberCount: number;
  avgMembersPerPod: number;
  hideWeightDefault: boolean;
  perMetricAclEnabled: boolean;
  payloadJson: Record<string, unknown>;
  signingSecret?: string;
}

export interface UpdateFamilyPodPlanInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  podName?: string;
  memberCount?: number;
  avgMembersPerPod?: number;
  hideWeightDefault?: boolean;
  perMetricAclEnabled?: boolean;
  status?: 'active' | 'sla_breach' | 'paused';
}

export class F60GranularAclRequiredError extends Error {
  public readonly podName: string;

  constructor(podName: string) {
    super(
      `Granular R22 per-metric visibility ACL required for pod "${podName}": hide_weight_default and per_metric_acl_enabled must both be true`
    );
    this.name = 'F60GranularAclRequiredError';
    this.podName = podName;
  }
}

export class F60SeatLimitExceededError extends Error {
  public readonly memberCount: number;

  constructor(memberCount: number) {
    super(
      `Family pod seat limit violated (${memberCount}): member_count must be between ${F60_MIN_MEMBER_COUNT} and ${F60_MAX_MEMBER_COUNT}`
    );
    this.name = 'F60SeatLimitExceededError';
    this.memberCount = memberCount;
  }
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F60FamilyPodRepository {
  private readonly clientFactory: DbClientFactory;
  private readonly signingSecret?: string;
  private readonly ephemeralSecret: string;

  constructor(
    clientFactory: DbClientFactory = defaultClientFactory,
    signingSecret?: string
  ) {
    this.clientFactory = clientFactory;
    this.signingSecret = signingSecret;
    this.ephemeralSecret = randomBytes(32).toString('hex');
  }

  private resolveSigningKey(override?: string): string {
    return (
      override ??
      this.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.JWT_SECRET ??
      this.ephemeralSecret
    );
  }

  private computePodAclHmac(payload: string, overrideSecret?: string): string {
    return createHmac('sha256', this.resolveSigningKey(overrideSecret))
      .update(payload)
      .digest('hex');
  }

  public async createOrReplay(input: CreateFamilyPodPlanInput): Promise<{
    item: F60FamilyPodPlanRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    if (
      input.hideWeightDefault !== true ||
      input.perMetricAclEnabled !== true
    ) {
      throw new F60GranularAclRequiredError(input.podName);
    }

    if (
      input.memberCount < F60_MIN_MEMBER_COUNT ||
      input.memberCount > F60_MAX_MEMBER_COUNT
    ) {
      throw new F60SeatLimitExceededError(input.memberCount);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_family_pod_plans_f60
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F60FamilyPodPlanRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.avg_members_per_pod) >= F60_MIN_AVG_MEMBERS_PER_POD_SLA,
        };
      }

      const podAclDigest = computeSha256Hex({
        tenantId: input.tenantId,
        podName: input.podName,
        memberCount: input.memberCount,
        avgMembersPerPod: input.avgMembersPerPod,
        hideWeightDefault: input.hideWeightDefault,
        perMetricAclEnabled: input.perMetricAclEnabled,
      });

      const podAclHmacPayload = `${input.tenantId}:${input.podName}:${podAclDigest}:${input.memberCount}:${input.avgMembersPerPod}`;
      const podAclHmac = this.computePodAclHmac(
        podAclHmacPayload,
        input.signingSecret
      );

      const slaMet = input.avgMembersPerPod >= F60_MIN_AVG_MEMBERS_PER_POD_SLA;
      const status: F60PodStatus = slaMet ? 'active' : 'sla_breach';

      const auditChecksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        podName: input.podName,
        memberCount: input.memberCount,
        avgMembersPerPod: input.avgMembersPerPod,
        hideWeightDefault: input.hideWeightDefault,
        perMetricAclEnabled: input.perMetricAclEnabled,
        podAclDigest,
        podAclHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_family_pod_plans_f60 (
           tenant_id, idempotency_key, pod_name, member_count,
           avg_members_per_pod, hide_weight_default, per_metric_acl_enabled,
           pod_acl_digest, pod_acl_hmac, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.podName,
          input.memberCount,
          input.avgMembersPerPod,
          input.hideWeightDefault,
          input.perMetricAclEnabled,
          podAclDigest,
          podAclHmac,
          status,
          JSON.stringify(input.payloadJson),
          auditChecksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F60FamilyPodPlanRow,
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
  ): Promise<F60FamilyPodPlanRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_family_pod_plans_f60
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F60FamilyPodPlanRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F60FamilyPodPlanRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_family_pod_plans_f60
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F60FamilyPodPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateFamilyPodPlanInput
  ): Promise<F60FamilyPodPlanRow | null> {
    if (
      input.hideWeightDefault === false ||
      input.perMetricAclEnabled === false
    ) {
      throw new F60GranularAclRequiredError(input.podName ?? input.id);
    }

    if (
      input.memberCount !== undefined &&
      (input.memberCount < F60_MIN_MEMBER_COUNT ||
        input.memberCount > F60_MAX_MEMBER_COUNT)
    ) {
      throw new F60SeatLimitExceededError(input.memberCount);
    }

    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        podName: input.podName ?? null,
        memberCount: input.memberCount ?? null,
        avgMembersPerPod: input.avgMembersPerPod ?? null,
        hideWeightDefault: input.hideWeightDefault ?? null,
        perMetricAclEnabled: input.perMetricAclEnabled ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_family_pod_plans_f60
         SET pod_name = COALESCE($4, pod_name),
             member_count = COALESCE($5, member_count),
             avg_members_per_pod = COALESCE($6, avg_members_per_pod),
             hide_weight_default = COALESCE($7, hide_weight_default),
             per_metric_acl_enabled = COALESCE($8, per_metric_acl_enabled),
             status = COALESCE($9, status),
             audit_checksum = $10,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.podName ?? null,
          input.memberCount ?? null,
          input.avgMembersPerPod ?? null,
          input.hideWeightDefault ?? null,
          input.perMetricAclEnabled ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F60FamilyPodPlanRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_family_pod_plans_f60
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
