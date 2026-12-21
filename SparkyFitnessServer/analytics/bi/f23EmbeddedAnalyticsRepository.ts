import { randomUUID } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeHmacSha256Hex,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';
import { resolveValidatedSigningSecret } from '../../middleware/prodAuthGuard.js';

export const EMBED_RENDER_P95_SLA_MS = 250;
export const DEFAULT_EMBED_TOKEN_TTL_SEC = 900;

export type F23ScheduleStatus = 'active' | 'paused' | 'revoked' | 'deleted';

export interface F23ReportScheduleRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  dashboard_slug: string;
  cron_expression: string;
  embed_token_jti: string;
  embed_token_hash: string;
  render_p95_ms: number;
  status: F23ScheduleStatus;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MintedEmbedToken {
  embedToken: string;
  jti: string;
  tokenHash: string;
  exp: number;
}

export interface CreateReportScheduleInput {
  tenantId: string;
  idempotencyKey: string;
  dashboardSlug: string;
  cronExpression: string;
  renderP95Ms: number;
  payloadJson: Record<string, unknown>;
  ttlSec?: number;
}

export interface UpdateReportScheduleInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  dashboardSlug?: string;
  cronExpression?: string;
  renderP95Ms?: number;
  status?: Exclude<F23ScheduleStatus, 'deleted'>;
  payloadJson?: Record<string, unknown>;
}

export interface MintEmbedTokenInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  ttlSec?: number;
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export function mintSignedEmbedToken(params: {
  tenantId: string;
  dashboardSlug: string;
  ttlSec?: number;
  signingSecret?: string;
  nowMs?: number;
}): MintedEmbedToken {
  const secret = resolveValidatedSigningSecret(params.signingSecret);
  const ttlSec = Math.min(
    3600,
    Math.max(60, Math.floor(params.ttlSec ?? DEFAULT_EMBED_TOKEN_TTL_SEC))
  );
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const exp = nowSec + ttlSec;
  const jti = randomUUID();

  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    'utf8'
  ).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({
      jti,
      tenantId: params.tenantId,
      dashboardSlug: params.dashboardSlug,
      exp,
    }),
    'utf8'
  ).toString('base64url');

  const signingInput = `${headerB64}.${payloadB64}`;
  const signatureHex = computeHmacSha256Hex(signingInput, secret);
  const embedToken = `${signingInput}.${signatureHex}`;
  const tokenHash = computeSha256Hex(embedToken);

  return { embedToken, jti, tokenHash, exp };
}

export class F23EmbeddedAnalyticsRepository {
  private readonly clientFactory: DbClientFactory;
  private readonly signingSecret?: string;

  public constructor(
    clientFactory: DbClientFactory = defaultClientFactory,
    signingSecret?: string
  ) {
    this.clientFactory = clientFactory;
    this.signingSecret = signingSecret;
  }

  public async createOrReplay(input: CreateReportScheduleInput): Promise<{
    item: F23ReportScheduleRow;
    idempotentReplay: boolean;
    embedToken: string | null;
    embedTokenExp: number | null;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_report_schedules_f23
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return {
          item: existing.rows[0] as unknown as F23ReportScheduleRow,
          idempotentReplay: true,
          embedToken: null,
          embedTokenExp: null,
        };
      }

      const minted = mintSignedEmbedToken({
        tenantId: input.tenantId,
        dashboardSlug: input.dashboardSlug,
        ttlSec: input.ttlSec,
        signingSecret: this.signingSecret,
      });

      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        dashboardSlug: input.dashboardSlug,
        cronExpression: input.cronExpression,
        embedTokenJti: minted.jti,
        embedTokenHash: minted.tokenHash,
        renderP95Ms: input.renderP95Ms,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_report_schedules_f23 (
           tenant_id, idempotency_key, dashboard_slug, cron_expression,
           embed_token_jti, embed_token_hash, render_p95_ms,
           status, version, payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1, $8::jsonb, $9)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.dashboardSlug,
          input.cronExpression,
          minted.jti,
          minted.tokenHash,
          input.renderP95Ms,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F23ReportScheduleRow,
        idempotentReplay: false,
        embedToken: minted.embedToken,
        embedTokenExp: minted.exp,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F23ReportScheduleRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_report_schedules_f23
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F23ReportScheduleRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F23ReportScheduleRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_report_schedules_f23
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F23ReportScheduleRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateReportScheduleInput
  ): Promise<F23ReportScheduleRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        dashboardSlug: input.dashboardSlug ?? null,
        cronExpression: input.cronExpression ?? null,
        renderP95Ms: input.renderP95Ms ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_report_schedules_f23
         SET dashboard_slug = COALESCE($4, dashboard_slug),
             cron_expression = COALESCE($5, cron_expression),
             render_p95_ms = COALESCE($6, render_p95_ms),
             status = COALESCE($7, status),
             payload_json = COALESCE($8::jsonb, payload_json),
             audit_checksum = $9,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.dashboardSlug ?? null,
          input.cronExpression ?? null,
          input.renderP95Ms ?? null,
          input.status ?? null,
          input.payloadJson ? JSON.stringify(input.payloadJson) : null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F23ReportScheduleRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async mintEmbedToken(input: MintEmbedTokenInput): Promise<{
    item: F23ReportScheduleRow;
    embedToken: string;
    embedTokenExp: number;
  } | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const currentRes = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_report_schedules_f23
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         LIMIT 1`,
        [input.id, input.tenantId, input.expectedVersion]
      );
      if (currentRes.rows.length === 0) {
        return null;
      }
      const current = currentRes.rows[0] as unknown as F23ReportScheduleRow;
      const minted = mintSignedEmbedToken({
        tenantId: input.tenantId,
        dashboardSlug: current.dashboard_slug,
        ttlSec: input.ttlSec,
        signingSecret: this.signingSecret,
      });
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        dashboardSlug: current.dashboard_slug,
        embedTokenJti: minted.jti,
        embedTokenHash: minted.tokenHash,
      });

      const updatedRes = await client.query(
        `UPDATE public.rj_sparky_fitness_report_schedules_f23
         SET embed_token_jti = $4,
             embed_token_hash = $5,
             audit_checksum = $6,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          minted.jti,
          minted.tokenHash,
          checksum,
        ]
      );
      if (updatedRes.rows.length === 0) {
        return null;
      }
      return {
        item: updatedRes.rows[0] as unknown as F23ReportScheduleRow,
        embedToken: minted.embedToken,
        embedTokenExp: minted.exp,
      };
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_report_schedules_f23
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
