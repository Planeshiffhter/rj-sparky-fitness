import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F74_ADOPTION_SLA_PCT = 15;

export interface F74WellnessMcpRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  agent_client_name: string;
  metric_scope_list: string[];
  r22_oauth_scoped: boolean;
  r38_firewall_passed: boolean;
  pro_mcp_adoption_pct: number;
  grant_digest: string;
  token_hmac: string;
  status: 'active' | 'sla_breach' | 'revoked' | 'deleted';
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateWellnessMcpInput {
  tenantId: string;
  idempotencyKey: string;
  agentClientName: string;
  metricScopeList: string[];
  r22OauthScoped: boolean;
  r38FirewallPassed: boolean;
  proMcpAdoptionPct: number;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateWellnessMcpInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  metricScopeList?: string[];
  proMcpAdoptionPct?: number;
  status?: 'active' | 'sla_breach' | 'revoked';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F74WellnessMcpRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateWellnessMcpInput): Promise<{
    item: F74WellnessMcpRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_mcp_grants_f74
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F74WellnessMcpRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: Number(row.pro_mcp_adoption_pct) >= F74_ADOPTION_SLA_PCT,
        };
      }

      const slaMet = input.proMcpAdoptionPct >= F74_ADOPTION_SLA_PCT;
      const status: 'active' | 'sla_breach' = slaMet ? 'active' : 'sla_breach';
      const grantDigest = computeSha256Hex({
        tenantId: input.tenantId,
        agentClientName: input.agentClientName,
        metricScopeList: input.metricScopeList,
        r22OauthScoped: input.r22OauthScoped,
        r38FirewallPassed: input.r38FirewallPassed,
      });
      const tokenHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${grantDigest}:${input.agentClientName}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        grantDigest,
        tokenHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_wellness_mcp_grants_f74 (
           tenant_id, idempotency_key, agent_client_name, metric_scope_list,
           r22_oauth_scoped, r38_firewall_passed, pro_mcp_adoption_pct,
           grant_digest, token_hmac, status, version, payload_json,
           audit_checksum
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, 1, $11::jsonb, $12)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.agentClientName,
          JSON.stringify(input.metricScopeList),
          input.r22OauthScoped,
          input.r38FirewallPassed,
          input.proMcpAdoptionPct,
          grantDigest,
          tokenHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F74WellnessMcpRow,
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
  ): Promise<F74WellnessMcpRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_mcp_grants_f74
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F74WellnessMcpRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F74WellnessMcpRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_wellness_mcp_grants_f74
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F74WellnessMcpRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateWellnessMcpInput
  ): Promise<F74WellnessMcpRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        metricScopeList: input.metricScopeList ?? null,
        proMcpAdoptionPct: input.proMcpAdoptionPct ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wellness_mcp_grants_f74
         SET metric_scope_list = COALESCE($4::jsonb, metric_scope_list),
             pro_mcp_adoption_pct = COALESCE($5, pro_mcp_adoption_pct),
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
          input.metricScopeList ? JSON.stringify(input.metricScopeList) : null,
          input.proMcpAdoptionPct ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F74WellnessMcpRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_wellness_mcp_grants_f74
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
