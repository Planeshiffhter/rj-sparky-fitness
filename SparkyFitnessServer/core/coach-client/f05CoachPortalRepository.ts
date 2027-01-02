import { randomUUID, timingSafeEqual } from 'node:crypto';
import { computeHmacSha256Hex } from '../prod/batch1Runtime.js';
import { z } from 'zod';
const weeklyQueries = {
  'workouts:read':
    'SELECT count(*)::int AS entries FROM public.exercise_entries WHERE user_id=$1 AND entry_date BETWEEN CURRENT_DATE-6 AND CURRENT_DATE',
  'nutrition:read':
    'SELECT count(*)::int AS entries FROM public.food_entries WHERE user_id=$1 AND entry_date BETWEEN CURRENT_DATE-6 AND CURRENT_DATE',
  'sleep:read':
    'SELECT count(*)::int AS entries FROM public.sleep_entries WHERE user_id=$1 AND entry_date BETWEEN CURRENT_DATE-6 AND CURRENT_DATE',
  'checkins:read':
    'SELECT count(*)::int AS entries FROM public.check_in_measurements WHERE user_id=$1 AND entry_date BETWEEN CURRENT_DATE-6 AND CURRENT_DATE',
} as const;
export const weeklyScope = z.enum([
  'workouts:read',
  'nutrition:read',
  'sleep:read',
  'checkins:read',
]);
const weeklyReport = z.object({
  scope: weeklyScope,
  entries: z.number().int().nonnegative(),
  as_of: z.iso.date(),
  proof: z.string().regex(/^[0-9a-f]{64}$/),
});
function reportProof(
  secret: string,
  tenant: string,
  portal: string,
  coach: string,
  version: number,
  scope: string,
  entries: number,
  asOf: string
) {
  return computeHmacSha256Hex(
    JSON.stringify([
      'weekly-share-v1',
      tenant,
      portal,
      coach,
      version,
      scope,
      entries,
      asOf,
    ]),
    secret
  );
}

import { getClient } from '../../db/poolManager.js';
import type { DbClientFactory, DbClientLike } from '../prod/batch1Runtime.js';

export type F05PortalStatus = 'active' | 'paused' | 'revoked' | 'deleted';

export interface F05CoachPortalRecord {
  id: string;
  tenantId: string;
  coachActorId: string;
  canShare: boolean;
  sharedScope: string | null;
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
  createDigest: string;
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
  can_share: boolean;
  shared_scope: string | null;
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
 (tenant_id=public.authenticated_user_id() AND tenant_id<>coach_actor_id) AS can_share,
 payload_json->'sharedWeek'->>'scope' AS shared_scope,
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
    canShare: row.can_share,
    sharedScope: row.shared_scope,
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
    idempotencyKey: string,
    createDigest: string
  ): Promise<F05CoachPortalRecord | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const result = await client.query(
        `
        SELECT ${PORTAL_SELECT_COLUMNS}
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND idempotency_key = $2 AND payload_json->>'createDigest'=$3
          AND deleted_at IS NULL
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
        LIMIT 1
        `,
        [tenantId, idempotencyKey, createDigest]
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
      await client.query('BEGIN');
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
          idempotency_key,payload_json,
          status,
          version
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11,jsonb_build_object('createDigest',$12::text), 'active', 1)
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
          input.idempotencyKey ?? portalId,
          input.createDigest,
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
      await client.query('COMMIT');
      return mapRowToRecord(row);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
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
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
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
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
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

  public async shareWeek(
    tenantId: string,
    portalId: string,
    version: number,
    scope: z.infer<typeof weeklyScope> | null,
    secret: string
  ) {
    const db = await this.clientFactory(tenantId);
    try {
      await db.query('BEGIN');
      const locked = await db.query(
        `SELECT coach_actor_id,version FROM public.r14_f05_coach_client_portals p
 WHERE p.id=$2 AND p.tenant_id=$1 AND p.tenant_id=public.authenticated_user_id() AND p.coach_actor_id<>p.tenant_id
 AND p.deleted_at IS NULL AND p.status='active'
 AND ($3::text IS NULL OR (p.scopes ? $3::text AND EXISTS (
 SELECT 1 FROM public.r14_f05_portal_policies q WHERE q.portal_id=p.id AND q.tenant_id=p.tenant_id AND q.scope=$3 AND q.effect='allow' AND q.granted
 ) AND NOT EXISTS (SELECT 1 FROM public.r14_f05_portal_policies q WHERE q.portal_id=p.id AND q.tenant_id=p.tenant_id AND q.scope=$3 AND (q.effect='deny' OR NOT q.granted)))) FOR UPDATE`,
        [tenantId, portalId, scope]
      );
      const current = locked.rows[0];
      if (!current) {
        await db.query('ROLLBACK');
        return 'NOT_FOUND' as const;
      }
      if (Number(current.version) !== version) {
        await db.query('ROLLBACK');
        return 'CONFLICT' as const;
      }
      let report = null;
      if (scope) {
        const data = await db.query(weeklyQueries[scope], [tenantId]);
        const entries = Number(data.rows[0].entries);
        const day = await db.query('SELECT CURRENT_DATE::text AS today');
        const asOf = String(day.rows[0].today);
        report = {
          scope,
          entries,
          as_of: asOf,
          proof: reportProof(
            secret,
            tenantId,
            portalId,
            String(current.coach_actor_id),
            version + 1,
            scope,
            entries,
            asOf
          ),
        };
      }
      const result = await db.query(
        `UPDATE public.r14_f05_coach_client_portals SET
 payload_json=CASE WHEN $3::jsonb IS NULL THEN payload_json-'sharedWeek' ELSE jsonb_set(payload_json,'{sharedWeek}',$3::jsonb) END,
 version=version+1,updated_at=NOW() WHERE tenant_id=$1 AND id=$2 AND version=$4 AND tenant_id=public.authenticated_user_id()
 RETURNING ${PORTAL_SELECT_COLUMNS}`,
        [tenantId, portalId, report ? JSON.stringify(report) : null, version]
      );
      const updated = mapRowToRecord(
        result.rows[0] as unknown as F05CoachPortalRow
      );
      await db.query('COMMIT');
      return updated;
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally {
      db.release?.();
    }
  }
  public async readWeek(
    tenantId: string,
    portalId: string,
    scope: z.infer<typeof weeklyScope>,
    secret: string
  ) {
    const db = await this.clientFactory(tenantId);
    try {
      const result = await db.query(
        `SELECT p.version,p.coach_actor_id,p.payload_json->'sharedWeek' AS report FROM public.r14_f05_coach_client_portals p
 WHERE p.tenant_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND p.status='active'
 AND p.coach_actor_id<>p.tenant_id AND public.authenticated_user_id() IN (p.coach_actor_id,p.tenant_id)
 AND p.scopes ? $3::text AND p.payload_json->'sharedWeek'->>'scope'=$3
 AND EXISTS (SELECT 1 FROM public.r14_f05_portal_policies q WHERE q.portal_id=p.id AND q.tenant_id=p.tenant_id AND q.scope=$3 AND q.granted AND q.effect='allow')
 AND NOT EXISTS (SELECT 1 FROM public.r14_f05_portal_policies q WHERE q.portal_id=p.id AND q.tenant_id=p.tenant_id AND q.scope=$3 AND (q.effect='deny' OR NOT q.granted))`,
        [tenantId, portalId, scope]
      );
      const row = result.rows[0];
      if (!row) return null;
      const parsed = weeklyReport.safeParse(row.report);
      if (!parsed.success) return null;
      const { entries, as_of, proof } = parsed.data;
      const expected = reportProof(
        secret,
        tenantId,
        portalId,
        String(row.coach_actor_id),
        Number(row.version),
        scope,
        entries,
        as_of
      );
      if (
        !timingSafeEqual(
          Buffer.from(proof, 'hex'),
          Buffer.from(expected, 'hex')
        )
      )
        return null;
      return { scope, entries, as_of, version: Number(row.version) };
    } finally {
      db.release?.();
    }
  }
  public async updatePortal(
    input: UpdateF05CoachPortalInput
  ): Promise<F05CoachPortalRecord | 'CONFLICT' | 'NOT_FOUND'> {
    const client = await this.clientFactory(input.tenantId);
    try {
      await client.query('BEGIN');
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

      setClauses.push("payload_json=payload_json-'sharedWeek'");
      setClauses.push('version = version + 1');
      setClauses.push('updated_at = NOW()');

      const updateResult = await client.query(
        `
        UPDATE public.r14_f05_coach_client_portals
        SET ${setClauses.join(', ')}
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3 AND status <> 'revoked'
          AND deleted_at IS NULL
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
        RETURNING ${PORTAL_SELECT_COLUMNS}
        `,
        params
      );

      const updatedRow = updateResult.rows[0] as unknown as
        F05CoachPortalRow | undefined;

      if (updatedRow) {
        if (input.scopes !== undefined || input.status !== undefined) {
          await client.query(
            `
            DELETE FROM public.r14_f05_portal_policies
            WHERE tenant_id = $1
              AND portal_id = $2
            `,
            [input.tenantId, input.portalId]
          );
          const activeScopes =
            updatedRow.status === 'active'
              ? parseScopes(updatedRow.scopes)
              : [];
          for (const scope of activeScopes) {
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
        await client.query('COMMIT');
        return mapRowToRecord(updatedRow);
      }

      const existingCheck = await client.query(
        `
        SELECT id, version
        FROM public.r14_f05_coach_client_portals
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
        LIMIT 1
        `,
        [input.tenantId, input.portalId]
      );
      await client.query('COMMIT');
      return existingCheck.rows.length > 0 ? 'CONFLICT' : 'NOT_FOUND';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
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
      await client.query('BEGIN');
      const result = await client.query(
        `
        UPDATE public.r14_f05_coach_client_portals
        SET status = 'deleted',payload_json=payload_json-'sharedWeek',
            deleted_at = NOW(),
            updated_at = NOW(),
            version = version + 1
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
          AND (tenant_id=public.authenticated_user_id()
               OR (coach_actor_id=public.authenticated_user_id() AND status='active'))
        RETURNING id
        `,
        [tenantId, portalId]
      );

      if (result.rows.length > 0)
        await client.query(
          `
        DELETE FROM public.r14_f05_portal_policies
        WHERE tenant_id = $1
          AND portal_id = $2
        `,
          [tenantId, portalId]
        );

      await client.query('COMMIT');
      return result.rows.length > 0;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release?.();
    }
  }
}
