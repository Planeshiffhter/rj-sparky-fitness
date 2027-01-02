import { randomUUID } from 'node:crypto';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export class PolicyReplayConflict extends Error {}

export type RebacPolicyEffect = 'allow' | 'deny';
export type RebacPolicyStatus = 'active' | 'inactive' | 'archived';

export interface RebacPolicyRecord {
  id: string;
  tenant_id: string;
  object_type: string;
  object_id: string;
  relation: string;
  subject_type: string;
  subject_id: string;
  effect: RebacPolicyEffect;
  caveat: Record<string, unknown>;
  status: RebacPolicyStatus;
  idempotency_key: string | null;
  payload_hash: string;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CreateRebacPolicyInput {
  tenantId: string;
  actorId: string;
  objectType: string;
  objectId: string;
  relation: string;
  subjectType?: string;
  subjectId: string;
  effect?: RebacPolicyEffect;
  caveat?: Record<string, unknown>;
  status?: Exclude<RebacPolicyStatus, 'archived'>;
  idempotencyKey?: string | null;
}

export interface CreateRebacPolicyResult {
  record: RebacPolicyRecord;
  replayed: boolean;
}

export interface UpdateRebacPolicyInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  effect?: RebacPolicyEffect;
  relation?: string;
  caveat?: Record<string, unknown>;
  status?: Exclude<RebacPolicyStatus, 'archived'>;
}

export interface RebacPermissionCheckResult {
  allowed: boolean;
  decision: 'allow' | 'deny' | 'default_deny';
  tenantId: string;
  objectType: string;
  objectId: string;
  relation: string;
  subjectId: string;
  matchedPolicyIds: string[];
  denyPolicyIds: string[];
  allowPolicyIds: string[];
  evaluatedAt: string;
}

const POLICY_SELECT_COLUMNS = `
  id,
  tenant_id,
  object_type,
  object_id,
  relation,
  subject_type,
  subject_id,
  effect,
  caveat,
  status,
  idempotency_key,
  payload_hash,
  version,
  created_by,
  created_at,
  updated_at,
  deleted_at
`;

const defaultDbClientFactory: DbClientFactory = async (
  tenantId: string
): Promise<DbClientLike> => {
  const client = await getClient(tenantId);
  return client as unknown as DbClientLike;
};

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toIsoString(value);
}

function parseCaveat(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return { unsupported: true };
    }
  }
  return { unsupported: true };
}

function mapPolicyRow(row: Record<string, unknown>): RebacPolicyRecord {
  const effect: RebacPolicyEffect = row.effect === 'allow' ? 'allow' : 'deny';
  const rawStatus = row.status;
  const status: RebacPolicyStatus =
    rawStatus === 'inactive' || rawStatus === 'archived' ? rawStatus : 'active';

  return {
    id: String(row.id ?? ''),
    tenant_id: String(row.tenant_id ?? ''),
    object_type: String(row.object_type ?? ''),
    object_id: String(row.object_id ?? ''),
    relation: String(row.relation ?? ''),
    subject_type: String(row.subject_type ?? 'user'),
    subject_id: String(row.subject_id ?? ''),
    effect,
    caveat: parseCaveat(row.caveat),
    status,
    idempotency_key:
      typeof row.idempotency_key === 'string' ? row.idempotency_key : null,
    payload_hash: String(row.payload_hash ?? ''),
    version:
      typeof row.version === 'number'
        ? row.version
        : Number.parseInt(String(row.version ?? '1'), 10) || 1,
    created_by: String(row.created_by ?? ''),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
    deleted_at: toNullableIsoString(row.deleted_at),
  };
}

export class F09RebacTenantRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory: DbClientFactory = defaultDbClientFactory) {
    this.clientFactory = clientFactory;
  }

  private async withClient<T>(
    tenantId: string,
    work: (client: DbClientLike) => Promise<T>
  ): Promise<T> {
    const client = await this.clientFactory(tenantId);
    try {
      return await work(client);
    } finally {
      client.release?.();
    }
  }

  public async createOrReplayPolicy(
    input: CreateRebacPolicyInput
  ): Promise<CreateRebacPolicyResult> {
    const subjectType = input.subjectType ?? 'user';
    const effect: RebacPolicyEffect = input.effect ?? 'allow';
    const caveat = input.caveat ?? {};
    const status = input.status ?? 'active';
    const normalizedIdempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    const payloadHash = computeSha256Hex({
      tenantId: input.tenantId,
      objectType: input.objectType,
      objectId: input.objectId,
      relation: input.relation,
      subjectType,
      subjectId: input.subjectId,
      effect,
      caveat,
      status,
    });

    return this.withClient(input.tenantId, async (client) => {
      const newId = randomUUID();
      const insertRes = await client.query(
        `INSERT INTO public.r14_f09_rebac_policies (
           id,
           tenant_id,
           object_type,
           object_id,
           relation,
           subject_type,
           subject_id,
           effect,
           caveat,
           status,
           idempotency_key,
           payload_hash,
           version,
           created_by,
           created_at,
           updated_at,
           deleted_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, 1, $13, NOW(), NOW(), NULL
         )
         ON CONFLICT (tenant_id,idempotency_key) DO NOTHING
         RETURNING ${POLICY_SELECT_COLUMNS}`,
        [
          newId,
          input.tenantId,
          input.objectType,
          input.objectId,
          input.relation,
          subjectType,
          input.subjectId,
          effect,
          JSON.stringify(caveat),
          status,
          normalizedIdempotencyKey ?? newId,
          payloadHash,
          input.actorId,
        ]
      );

      const insertedRow = insertRes.rows[0];
      if (!insertedRow) {
        const existing = await client.query(
          `SELECT ${POLICY_SELECT_COLUMNS} FROM public.r14_f09_rebac_policies
    WHERE tenant_id=$1 AND idempotency_key=$2 AND payload_hash=$3 AND created_by=$4 AND deleted_at IS NULL`,
          [input.tenantId, normalizedIdempotencyKey, payloadHash, input.actorId]
        );
        const row = existing.rows[0];
        if (!row) throw new PolicyReplayConflict();
        return { record: mapPolicyRow(row), replayed: true };
      }

      return {
        record: mapPolicyRow(insertedRow),
        replayed: false,
      };
    });
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<RebacPolicyRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `SELECT ${POLICY_SELECT_COLUMNS}
         FROM public.r14_f09_rebac_policies
         WHERE tenant_id = $1
           AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows.map((row) => mapPolicyRow(row));
    });
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<RebacPolicyRecord | null> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `SELECT ${POLICY_SELECT_COLUMNS}
         FROM public.r14_f09_rebac_policies
         WHERE tenant_id = $1
           AND id = $2
           AND deleted_at IS NULL
         LIMIT 1`,
        [tenantId, id]
      );
      const row = res.rows[0];
      return row ? mapPolicyRow(row) : null;
    });
  }

  public async checkPermission(
    tenantId: string,
    objectType: string,
    objectId: string,
    relation: string,
    subjectId: string
  ): Promise<RebacPermissionCheckResult> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `WITH RECURSIVE memberships(group_id) AS (
           SELECT g.object_id FROM public.r14_f09_rebac_policies g
           WHERE g.tenant_id=$1 AND g.created_by=g.tenant_id AND g.object_type='group'
             AND g.subject_type='user' AND g.subject_id=$5 AND g.relation='member'
             AND g.effect='allow' AND g.caveat='{}'::jsonb AND g.status='active' AND g.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.r14_f09_rebac_policies d WHERE d.tenant_id=g.tenant_id
               AND d.object_type='group' AND d.object_id=g.object_id AND d.relation='member'
               AND d.subject_type='user' AND d.subject_id=$5 AND d.status='active' AND d.deleted_at IS NULL AND d.effect='deny')
           UNION
           SELECT g.object_id FROM public.r14_f09_rebac_policies g JOIN memberships m ON m.group_id=g.subject_id
           WHERE g.tenant_id=$1 AND g.created_by=g.tenant_id AND g.object_type='group' AND g.relation='member'
             AND g.subject_type='group' AND g.effect='allow' AND g.caveat='{}'::jsonb AND g.status='active' AND g.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.r14_f09_rebac_policies d WHERE d.tenant_id=g.tenant_id
               AND d.object_type='group' AND d.object_id=g.object_id AND d.relation='member'
               AND ((d.subject_type='group' AND d.subject_id=g.subject_id) OR (d.subject_type='user' AND d.subject_id=$5))
               AND d.status='active' AND d.deleted_at IS NULL AND d.effect='deny')
         )
         SELECT ${POLICY_SELECT_COLUMNS} FROM public.r14_f09_rebac_policies
         WHERE tenant_id=$1 AND created_by=tenant_id AND object_type=$2 AND object_id=$3
           AND ((subject_type='user' AND subject_id=$5) OR ($2 <> 'fitness_feature' AND subject_type='group' AND subject_id IN (SELECT group_id FROM memberships)))
           AND CASE WHEN $2='fitness_feature' THEN
             $3 IN ('f05','f49','f61','f64') AND $4 IN ('read','write') AND relation IN ('read','write') AND
             (effect='deny' OR relation='write' OR $4='read')
             ELSE relation=$4 END
           AND status='active' AND deleted_at IS NULL
         ORDER BY updated_at DESC`,
        [tenantId, objectType, objectId, relation, subjectId]
      );

      const records = res.rows.map((row) => mapPolicyRow(row));
      const denyPolicyIds: string[] = [];
      const allowPolicyIds: string[] = [];

      for (const rec of records) {
        if (rec.effect === 'deny' || Object.keys(rec.caveat).length !== 0) {
          denyPolicyIds.push(rec.id);
        } else {
          allowPolicyIds.push(rec.id);
        }
      }

      const matchedPolicyIds = [...denyPolicyIds, ...allowPolicyIds];
      let decision: 'allow' | 'deny' | 'default_deny' = 'default_deny';
      let allowed = false;

      if (denyPolicyIds.length > 0) {
        decision = 'deny';
        allowed = false;
      } else if (allowPolicyIds.length > 0) {
        decision = 'allow';
        allowed = true;
      }

      return {
        allowed,
        decision,
        tenantId,
        objectType,
        objectId,
        relation,
        subjectId,
        matchedPolicyIds,
        denyPolicyIds,
        allowPolicyIds,
        evaluatedAt: new Date().toISOString(),
      };
    });
  }

  public async updateWithOptimisticLock(
    input: UpdateRebacPolicyInput
  ): Promise<RebacPolicyRecord | null> {
    const caveatJson =
      input.caveat !== undefined ? JSON.stringify(input.caveat) : null;

    return this.withClient(input.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE public.r14_f09_rebac_policies
         SET effect = COALESCE($4, effect),
             relation = COALESCE($5, relation),
             caveat = COALESCE($6::jsonb, caveat),
             status = COALESCE($7, status),
             version = version + 1,
             updated_at = NOW()
         WHERE tenant_id = $1
           AND id = $2
           AND version = $3
           AND deleted_at IS NULL
         RETURNING ${POLICY_SELECT_COLUMNS}`,
        [
          input.tenantId,
          input.id,
          input.expectedVersion,
          input.effect ?? null,
          input.relation ?? null,
          caveatJson,
          input.status ?? null,
        ]
      );

      const updatedRow = res.rows[0];
      return updatedRow ? mapPolicyRow(updatedRow) : null;
    });
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    return this.withClient(tenantId, async (client) => {
      const res = await client.query(
        `UPDATE public.r14_f09_rebac_policies
         SET deleted_at = NOW(),
             status = 'archived',
             updated_at = NOW()
         WHERE tenant_id = $1
           AND id = $2
           AND deleted_at IS NULL
         RETURNING id`,
        [tenantId, id]
      );
      return res.rows.length > 0;
    });
  }
}
