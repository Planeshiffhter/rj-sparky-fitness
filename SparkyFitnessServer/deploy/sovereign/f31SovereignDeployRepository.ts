import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F31_COLD_BOOT_SLA_SEC = 90;

export interface F31DeploymentReleaseRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  release_tag: string;
  helm_chart_version: string;
  bundle_sha256: string;
  cold_boot_sec: number;
  airgapped_verified: boolean;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateSovereignReleaseInput {
  tenantId: string;
  idempotencyKey: string;
  releaseTag: string;
  helmChartVersion: string;
  coldBootSec: number;
  airgappedVerified: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateSovereignReleaseInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  coldBootSec?: number;
  airgappedVerified?: boolean;
  status?: 'reconciled' | 'sla_breach' | 'rolled_back';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F31SovereignDeployRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateSovereignReleaseInput): Promise<{
    item: F31DeploymentReleaseRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_deployment_release_meta_f31
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F31DeploymentReleaseRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.cold_boot_sec < F31_COLD_BOOT_SLA_SEC,
        };
      }

      const slaMet = input.coldBootSec < F31_COLD_BOOT_SLA_SEC;
      const status = slaMet ? 'reconciled' : 'sla_breach';
      const bundleSha256 = computeSha256Hex({
        tenantId: input.tenantId,
        releaseTag: input.releaseTag,
        helmChartVersion: input.helmChartVersion,
        airgappedVerified: input.airgappedVerified,
      });
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        releaseTag: input.releaseTag,
        helmChartVersion: input.helmChartVersion,
        bundleSha256,
        coldBootSec: input.coldBootSec,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_deployment_release_meta_f31 (
           tenant_id, idempotency_key, release_tag, helm_chart_version,
           bundle_sha256, cold_boot_sec, airgapped_verified,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.releaseTag,
          input.helmChartVersion,
          bundleSha256,
          input.coldBootSec,
          input.airgappedVerified,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F31DeploymentReleaseRow,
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
  ): Promise<F31DeploymentReleaseRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_deployment_release_meta_f31
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F31DeploymentReleaseRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F31DeploymentReleaseRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_deployment_release_meta_f31
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F31DeploymentReleaseRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateSovereignReleaseInput
  ): Promise<F31DeploymentReleaseRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        coldBootSec: input.coldBootSec ?? null,
        airgappedVerified: input.airgappedVerified ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_deployment_release_meta_f31
         SET cold_boot_sec = COALESCE($4, cold_boot_sec),
             airgapped_verified = COALESCE($5, airgapped_verified),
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
          input.coldBootSec ?? null,
          input.airgappedVerified ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F31DeploymentReleaseRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_deployment_release_meta_f31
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
