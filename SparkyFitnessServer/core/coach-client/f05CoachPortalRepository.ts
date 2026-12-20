import { randomUUID } from 'node:crypto';
import { getClient } from '../../db/poolManager.js';
import type { DbClientFactory, DbClientLike } from '../prod/batch1Runtime.js';

export type F05PortalStatus = 'active' | 'paused' | 'revoked' | 'deleted';

export interface F05CoachPortalRecord {
  id: string;
  tenantId: string;
  coachActorId: string;
  portalName: string;
  clientEmailHash: string;
  coachNotesCiphertext: string;
  coachNotesIv: string;
  coachNotesAuthTag: string;
  grantSignature: string;
  scopes: string[];
  idempotencyKey: string | null;
  status: F05PortalStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CreateF05CoachPortalInput {
  tenantId: string;
  coachActorId: string;
  portalName: string;
  clientEmailHash: string;
  coachNotesCiphertext: string;
  coachNotesIv: string;
  coachNotesAuthTag: string;
  grantSignature: string;
  scopes: string[];
  idempotencyKey?: string | null;
}

export interface UpdateF05CoachPortalInput {
  tenantId: string;
  portalId: string;
  expectedVersion: number;
  portalName?: string;
  coachNotesCiphertext?: string;
  coachNotesIv?: string;
  coachNotesAuthTag?: string;
  grantSignature?: string;
  scopes?: string[];
  status?: Exclude<F05PortalStatus, 'deleted'>;
}

interface F05CoachPortalRow {
  id: string;
  tenant_id: string;
  coach_actor_id: string;
  portal_name: string;
  client_email_hash: string;
  coach_notes_ciphertext: string;
  coach_notes_iv: string;
  coach_notes_auth_tag: string;
  grant_signature: string;
  scopes: string[] | string;
  idempotency_key: string | null;
  status: F05PortalStatus;
  version: number | string;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

const PORTAL_SELECT_COLUMNS = `
  id,
  tenant_id,
  coach_actor_id,
  portal_name,
  client_email_hash,
  coach_notes_ciphertext,
  coach_notes_iv,
  coach_notes_auth_tag,
  grant_signature,
  scopes,
  idempotency_key,
  status,
  version,
  created_at,
  updated_at,
  deleted_at
`;

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function parseScopes(raw: string[] | string): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item));
    }
  } catch {
    return [];
  }
  return [];
}

function mapRowToRecord(row: F05CoachPortalRow): F05CoachPortalRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    coachActorId: row.coach_actor_id,
    portalName: row.portal_name,
    clientEmailHash: row.client_email_hash,
    coachNotesCiphertext: row.coach_notes_ciphertext,
    coachNotesIv: row.coach_notes_iv,
    coachNotesAuthTag: row.coach_notes_auth_tag,
    grantSignature: row.grant_signature,
    scopes: parseScopes(row.scopes),
    idempotencyKey: row.idempotency_key,
    status: row.status,
    version: Number(row.version),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    deletedAt: row.deleted_at ? toIsoString(row.deleted_at) : null,
  };
}

export class F05CoachPortalRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string): Promise<DbClientLike> =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  public async findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<F05CoachPortalRecord | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${PORTAL_SELECT_COLUMNS}
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [tenantId, idempotencyKey]
      );
      const row = result.rows[0] as unknown as F05CoachPortalRow | undefined;
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async createPortal(
    input: CreateF05CoachPortalInput
  ): Promise<F05CoachPortalRecord> {
    const client = await this.clientFactory(input.tenantId);
    const portalId = randomUUID();
    const scopesJson = JSON.stringify(input.scopes);
    try {
      const portalResult = await client.query(
        `
        INSERT INTO public.r14_f05_coach_client_portals (
          id,
          tenant_id,
          coach_actor_id,
          portal_name,
          client_email_hash,
          coach_notes_ciphertext,
          coach_notes_iv,
          coach_notes_auth_tag,
          grant_signature,
          scopes,
          idempotency_key,
          status,
          version
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, 'active', 1)
        RETURNING ${PORTAL_SELECT_COLUMNS}
        `,
        [
          portalId,
          input.tenantId,
          input.coachActorId,
          input.portalName,
          input.clientEmailHash,
          input.coachNotesCiphertext,
          input.coachNotesIv,
          input.coachNotesAuthTag,
          input.grantSignature,
          scopesJson,
          input.idempotencyKey ?? null,
        ]
      );

      for (const scope of input.scopes) {
        await client.query(
          `
          INSERT INTO public.r14_f05_portal_policies (
            id,
            portal_id,
            tenant_id,
            scope,
            effect
          )
          VALUES ($1, $2, $3, $4, 'allow')
          `,
          [randomUUID(), portalId, input.tenantId, scope]
        );
      }

      const row = portalResult.rows[0] as unknown as
        F05CoachPortalRow | undefined;
      if (!row) {
        throw new Error('Failed to persist coach-client portal row.');
      }
      return mapRowToRecord(row);
    } finally {
      client.release?.();
    }
  }

  public async listPortals(
    tenantId: string,
    limit = 50,
    offset = 0
  ): Promise<F05CoachPortalRecord[]> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${PORTAL_SELECT_COLUMNS}
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
        `,
        [tenantId, limit, offset]
      );
      return result.rows.map((raw) =>
        mapRowToRecord(raw as unknown as F05CoachPortalRow)
      );
    } finally {
      client.release?.();
    }
  }

  public async getPortalById(
    tenantId: string,
    portalId: string
  ): Promise<F05CoachPortalRecord | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${PORTAL_SELECT_COLUMNS}
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [tenantId, portalId]
      );
      const row = result.rows[0] as unknown as F05CoachPortalRow | undefined;
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async updatePortal(
    input: UpdateF05CoachPortalInput
  ): Promise<F05CoachPortalRecord | 'CONFLICT' | 'NOT_FOUND'> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const setClauses: string[] = [];
      const params: unknown[] = [
        input.tenantId,
        input.portalId,
        input.expectedVersion,
      ];
      let nextIdx = 4;

      if (input.portalName !== undefined) {
        setClauses.push(`portal_name = $${nextIdx}`);
        params.push(input.portalName);
        nextIdx += 1;
      }
      if (input.coachNotesCiphertext !== undefined) {
        setClauses.push(`coach_notes_ciphertext = $${nextIdx}`);
        params.push(input.coachNotesCiphertext);
        nextIdx += 1;
      }
      if (input.coachNotesIv !== undefined) {
        setClauses.push(`coach_notes_iv = $${nextIdx}`);
        params.push(input.coachNotesIv);
        nextIdx += 1;
      }
      if (input.coachNotesAuthTag !== undefined) {
        setClauses.push(`coach_notes_auth_tag = $${nextIdx}`);
        params.push(input.coachNotesAuthTag);
        nextIdx += 1;
      }
      if (input.grantSignature !== undefined) {
        setClauses.push(`grant_signature = $${nextIdx}`);
        params.push(input.grantSignature);
        nextIdx += 1;
      }
      if (input.scopes !== undefined) {
        setClauses.push(`scopes = $${nextIdx}::jsonb`);
        params.push(JSON.stringify(input.scopes));
        nextIdx += 1;
      }
      if (input.status !== undefined) {
        setClauses.push(`status = $${nextIdx}`);
        params.push(input.status);
        nextIdx += 1;
      }

      setClauses.push('version = version + 1');
      setClauses.push('updated_at = NOW()');

      const updateResult = await client.query(
        `
        UPDATE public.r14_f05_coach_client_portals
        SET ${setClauses.join(', ')}
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${PORTAL_SELECT_COLUMNS}
        `,
        params
      );

      const updatedRow = updateResult.rows[0] as unknown as
        F05CoachPortalRow | undefined;

      if (updatedRow) {
        if (input.scopes !== undefined) {
          await client.query(
            `
            DELETE FROM public.r14_f05_portal_policies
            WHERE tenant_id = $1
              AND portal_id = $2
            `,
            [input.tenantId, input.portalId]
          );
          for (const scope of input.scopes) {
            await client.query(
              `
              INSERT INTO public.r14_f05_portal_policies (
                id,
                portal_id,
                tenant_id,
                scope,
                effect
              )
              VALUES ($1, $2, $3, $4, 'allow')
              `,
              [randomUUID(), input.portalId, input.tenantId, scope]
            );
          }
        }
        return mapRowToRecord(updatedRow);
      }

      const existingCheck = await client.query(
        `
        SELECT id, version
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.tenantId, input.portalId]
      );
      return existingCheck.rows.length > 0 ? 'CONFLICT' : 'NOT_FOUND';
    } finally {
      client.release?.();
    }
  }

  public async deletePortalCascade(
    tenantId: string,
    portalId: string
  ): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      await client.query(
        `
        DELETE FROM public.r14_f05_portal_policies
        WHERE tenant_id = $1
          AND portal_id = $2
        `,
        [tenantId, portalId]
      );

      const result = await client.query(
        `
        UPDATE public.r14_f05_coach_client_portals
        SET status = 'deleted',
            deleted_at = NOW(),
            updated_at = NOW(),
            version = version + 1
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        RETURNING id
        `,
        [tenantId, portalId]
      );

      return result.rows.length > 0;
    } finally {
      client.release?.();
    }
  }
}
