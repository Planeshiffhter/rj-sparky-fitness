import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F38_ONBOARDING_SLA_SEC = 120;

export const F38_ALLOWED_SHELL_ROUTES = new Set([
  '/dashboard',
  '/nutrition',
  '/workouts',
  '/coach',
  '/privacy',
]);

export function validateShellRoutes(routes: string[]): string[] {
  return routes.filter((route) => !F38_ALLOWED_SHELL_ROUTES.has(route));
}

export type F38SsoMode = 'oidc' | 'saml' | 'passkey' | 'local';
export type F38ProfileStatus = 'ready' | 'sla_breach' | 'draft' | 'deleted';

export interface F38StandaloneWebProfileRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  workspace_slug: string;
  sso_mode: string;
  onboarding_sec: number;
  enabled_routes_json: string[];
  wcag_aa_verified: boolean;
  shell_digest: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateStandaloneWebProfileInput {
  tenantId: string;
  idempotencyKey: string;
  workspaceSlug: string;
  ssoMode: F38SsoMode;
  onboardingSec: number;
  enabledRoutes: string[];
  wcagAaVerified: boolean;
  payloadJson: Record<string, unknown>;
}

export interface UpdateStandaloneWebProfileInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  workspaceSlug?: string;
  ssoMode?: F38SsoMode;
  onboardingSec?: number;
  enabledRoutes?: string[];
  wcagAaVerified?: boolean;
  status?: 'ready' | 'sla_breach' | 'draft';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F38StandaloneWebRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateStandaloneWebProfileInput): Promise<{
    item: F38StandaloneWebProfileRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_standalone_web_profiles_f38
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F38StandaloneWebProfileRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet: row.onboarding_sec < F38_ONBOARDING_SLA_SEC,
        };
      }

      const normalizedSlug = input.workspaceSlug.trim().toLowerCase();
      const shellDigest = computeSha256Hex({
        workspaceSlug: normalizedSlug,
        ssoMode: input.ssoMode,
        enabledRoutes: input.enabledRoutes,
        wcagAaVerified: input.wcagAaVerified,
        payloadJson: input.payloadJson,
      });
      const slaMet = input.onboardingSec < F38_ONBOARDING_SLA_SEC;
      const status = slaMet ? 'ready' : 'sla_breach';

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        workspaceSlug: normalizedSlug,
        ssoMode: input.ssoMode,
        onboardingSec: input.onboardingSec,
        enabledRoutes: input.enabledRoutes,
        wcagAaVerified: input.wcagAaVerified,
        shellDigest,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_standalone_web_profiles_f38 (
           tenant_id, idempotency_key, workspace_slug, sso_mode,
           onboarding_sec, enabled_routes_json, wcag_aa_verified,
           shell_digest, status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, 1, $10::jsonb, $11)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          normalizedSlug,
          input.ssoMode,
          input.onboardingSec,
          JSON.stringify(input.enabledRoutes),
          input.wcagAaVerified,
          shellDigest,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F38StandaloneWebProfileRow,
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
  ): Promise<F38StandaloneWebProfileRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_standalone_web_profiles_f38
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F38StandaloneWebProfileRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F38StandaloneWebProfileRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_standalone_web_profiles_f38
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F38StandaloneWebProfileRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateStandaloneWebProfileInput
  ): Promise<F38StandaloneWebProfileRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const normalizedSlug =
        input.workspaceSlug !== undefined
          ? input.workspaceSlug.trim().toLowerCase()
          : null;
      const enabledRoutesJson =
        input.enabledRoutes !== undefined
          ? JSON.stringify(input.enabledRoutes)
          : null;
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        workspaceSlug: normalizedSlug,
        ssoMode: input.ssoMode ?? null,
        onboardingSec: input.onboardingSec ?? null,
        enabledRoutes: input.enabledRoutes ?? null,
        wcagAaVerified: input.wcagAaVerified ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_standalone_web_profiles_f38
         SET workspace_slug = COALESCE($4, workspace_slug),
             sso_mode = COALESCE($5, sso_mode),
             onboarding_sec = COALESCE($6, onboarding_sec),
             enabled_routes_json = COALESCE($7::jsonb, enabled_routes_json),
             wcag_aa_verified = COALESCE($8, wcag_aa_verified),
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
          normalizedSlug,
          input.ssoMode ?? null,
          input.onboardingSec ?? null,
          enabledRoutesJson,
          input.wcagAaVerified ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F38StandaloneWebProfileRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_standalone_web_profiles_f38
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
