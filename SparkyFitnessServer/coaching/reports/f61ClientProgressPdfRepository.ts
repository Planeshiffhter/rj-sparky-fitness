import { createHmac } from 'node:crypto';
import {
  type DbClientFactory,
  type DbClientLike,
  computeSha256Hex,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export const F61_COACH_WEEKLY_USE_SLA_PCT = 90;
export const F61_DEFAULT_TEMPLATE_ID = 'r01_deterministic_v1';

export interface F61ClientProgressPackRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  client_label: string;
  template_id: string;
  coach_weekly_use_pct: number;
  white_label_brand: string;
  r38_narrative_enabled: boolean;
  coach_token_scoped: boolean;
  pdf_pack_digest: string;
  pack_hmac: string;
  status: string;
  version: number;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateClientProgressPackInput {
  tenantId: string;
  idempotencyKey: string;
  clientLabel: string;
  templateId: string;
  coachWeeklyUsePct: number;
  whiteLabelBrand: string;
  r38NarrativeEnabled: boolean;
  coachTokenScoped: boolean;
  signingSecret: string;
  payloadJson: Record<string, unknown>;
}

export interface UpdateClientProgressPackInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  coachWeeklyUsePct?: number;
  whiteLabelBrand?: string;
  status?: 'rendered' | 'sla_breach' | 'archived';
}

function defaultClientFactory(tenantId: string): Promise<DbClientLike> {
  return getClient(tenantId) as unknown as Promise<DbClientLike>;
}

export class F61ClientProgressPdfRepository {
  private readonly clientFactory: DbClientFactory;

  constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async createOrReplay(input: CreateClientProgressPackInput): Promise<{
    item: F61ClientProgressPackRow;
    idempotentReplay: boolean;
    slaMet: boolean;
  }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_client_progress_packs_f61
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as unknown as F61ClientProgressPackRow;
        return {
          item: row,
          idempotentReplay: true,
          slaMet:
            Number(row.coach_weekly_use_pct) >= F61_COACH_WEEKLY_USE_SLA_PCT,
        };
      }

      const slaMet = input.coachWeeklyUsePct >= F61_COACH_WEEKLY_USE_SLA_PCT;
      const status = slaMet ? 'rendered' : 'sla_breach';
      const pdfPackDigest = computeSha256Hex({
        tenantId: input.tenantId,
        clientLabel: input.clientLabel,
        templateId: input.templateId,
        whiteLabelBrand: input.whiteLabelBrand,
        r38NarrativeEnabled: input.r38NarrativeEnabled,
      });
      const packHmac = createHmac('sha256', input.signingSecret)
        .update(`${input.tenantId}:${pdfPackDigest}:${input.whiteLabelBrand}`)
        .digest('hex');
      const checksum = computeSha256Hex({
        tenantId: input.tenantId,
        idempotencyKey: input.idempotencyKey,
        pdfPackDigest,
        packHmac,
        status,
      });

      const inserted = await client.query(
        `INSERT INTO public.rj_sparky_fitness_client_progress_packs_f61 (
           tenant_id, idempotency_key, client_label, template_id,
           coach_weekly_use_pct, white_label_brand, r38_narrative_enabled,
           coach_token_scoped, pdf_pack_digest, pack_hmac, status, version,
           payload_json, audit_checksum
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12::jsonb, $13)
         RETURNING *`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.clientLabel,
          input.templateId,
          input.coachWeeklyUsePct,
          input.whiteLabelBrand,
          input.r38NarrativeEnabled,
          input.coachTokenScoped,
          pdfPackDigest,
          packHmac,
          status,
          JSON.stringify(input.payloadJson),
          checksum,
        ]
      );

      return {
        item: inserted.rows[0] as unknown as F61ClientProgressPackRow,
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
  ): Promise<F61ClientProgressPackRow[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const safeLimit = Math.min(200, Math.max(1, limit));
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_client_progress_packs_f61
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows as unknown as F61ClientProgressPackRow[];
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F61ClientProgressPackRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT * FROM public.rj_sparky_fitness_client_progress_packs_f61
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F61ClientProgressPackRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateClientProgressPackInput
  ): Promise<F61ClientProgressPackRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const checksum = computeSha256Hex({
        id: input.id,
        tenantId: input.tenantId,
        expectedVersion: input.expectedVersion,
        coachWeeklyUsePct: input.coachWeeklyUsePct ?? null,
        whiteLabelBrand: input.whiteLabelBrand ?? null,
        status: input.status ?? null,
      });

      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_client_progress_packs_f61
         SET coach_weekly_use_pct = COALESCE($4, coach_weekly_use_pct),
             white_label_brand = COALESCE($5, white_label_brand),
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
          input.coachWeeklyUsePct ?? null,
          input.whiteLabelBrand ?? null,
          input.status ?? null,
          checksum,
        ]
      );
      return res.rows.length > 0
        ? (res.rows[0] as unknown as F61ClientProgressPackRow)
        : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.rj_sparky_fitness_client_progress_packs_f61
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
