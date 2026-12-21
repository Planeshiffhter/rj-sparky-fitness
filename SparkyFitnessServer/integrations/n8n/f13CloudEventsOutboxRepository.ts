import { randomUUID } from 'node:crypto';
import {
  buildCloudEvent,
  computeSha256Hex,
  type CloudEventEnvelope,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';
import { getClient } from '../../db/poolManager.js';

export type CloudEventDispatchStatus =
  'pending' | 'dispatched' | 'delivered' | 'failed' | 'dead_letter';

export const VALID_DISPATCH_STATUSES: ReadonlySet<CloudEventDispatchStatus> =
  new Set<CloudEventDispatchStatus>([
    'pending',
    'dispatched',
    'delivered',
    'failed',
    'dead_letter',
  ]);

export interface CloudEventOutboxRecord {
  id: string;
  tenantId: string;
  idempotencyKey: string;
  payloadHash: string;
  eventType: string;
  eventSource: string;
  eventSubject: string;
  workflowTarget: string;
  cloudEvent: CloudEventEnvelope<Record<string, unknown>>;
  dispatchStatus: CloudEventDispatchStatus;
  attemptCount: number;
  lastError: string | null;
  dispatchedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface EnqueueCloudEventInput {
  tenantId: string;
  idempotencyKey: string;
  eventType: string;
  eventSource: string;
  eventSubject: string;
  workflowTarget: string;
  data: Record<string, unknown>;
}

export interface EnqueueCloudEventResult {
  record: CloudEventOutboxRecord;
  replayed: boolean;
}

export interface UpdateCloudEventOutboxInput {
  tenantId: string;
  id: string;
  expectedVersion: number;
  dispatchStatus?: CloudEventDispatchStatus;
  attemptCount?: number;
  lastError?: string | null;
  workflowTarget?: string;
  dispatchedAt?: string | null;
}

const SELECT_COLUMNS = `
  id,
  tenant_id,
  idempotency_key,
  payload_hash,
  event_type,
  event_source,
  event_subject,
  workflow_target,
  cloudevent_envelope,
  dispatch_status,
  attempt_count,
  last_error,
  dispatched_at,
  version,
  created_at,
  updated_at,
  deleted_at
`;

const defaultClientFactory: DbClientFactory = async (
  tenantId: string
): Promise<DbClientLike> => {
  const client = await getClient(tenantId);
  return client as unknown as DbClientLike;
};

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asIsoTimestamp(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date(0).toISOString();
}

function asNullableIsoTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return null;
}

function asDispatchStatus(value: unknown): CloudEventDispatchStatus {
  if (
    typeof value === 'string' &&
    VALID_DISPATCH_STATUSES.has(value as CloudEventDispatchStatus)
  ) {
    return value as CloudEventDispatchStatus;
  }
  return 'pending';
}

function asCloudEventEnvelope(
  value: unknown,
  fallback: {
    id: string;
    type: string;
    source: string;
    subject: string;
    time: string;
  }
): CloudEventEnvelope<Record<string, unknown>> {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      raw = null;
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const dataObj =
      obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, unknown>)
        : {};
    return {
      specversion: '1.0',
      id: asString(obj.id, fallback.id),
      source: asString(obj.source, fallback.source),
      type: asString(obj.type, fallback.type),
      subject: asString(obj.subject, fallback.subject),
      time: asString(obj.time, fallback.time),
      datacontenttype: 'application/json',
      data: dataObj,
    };
  }
  return {
    specversion: '1.0',
    id: fallback.id,
    source: fallback.source,
    type: fallback.type,
    subject: fallback.subject,
    time: fallback.time,
    datacontenttype: 'application/json',
    data: {},
  };
}

function mapRowToRecord(row: Record<string, unknown>): CloudEventOutboxRecord {
  const id = asString(row.id);
  const eventType = asString(row.event_type);
  const eventSource = asString(row.event_source);
  const eventSubject = asString(row.event_subject);
  const createdAt = asIsoTimestamp(row.created_at);

  return {
    id,
    tenantId: asString(row.tenant_id),
    idempotencyKey: asString(row.idempotency_key),
    payloadHash: asString(row.payload_hash),
    eventType,
    eventSource,
    eventSubject,
    workflowTarget: asString(row.workflow_target, 'n8n'),
    cloudEvent: asCloudEventEnvelope(row.cloudevent_envelope, {
      id,
      type: eventType,
      source: eventSource,
      subject: eventSubject,
      time: createdAt,
    }),
    dispatchStatus: asDispatchStatus(row.dispatch_status),
    attemptCount: asNumber(row.attempt_count, 0),
    lastError: asNullableString(row.last_error),
    dispatchedAt: asNullableIsoTimestamp(row.dispatched_at),
    version: asNumber(row.version, 1),
    createdAt,
    updatedAt: asIsoTimestamp(row.updated_at),
    deletedAt: asNullableIsoTimestamp(row.deleted_at),
  };
}

export class F13CloudEventsOutboxRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory: DbClientFactory = defaultClientFactory) {
    this.clientFactory = clientFactory;
  }

  public async enqueueOrReplay(
    input: EnqueueCloudEventInput
  ): Promise<EnqueueCloudEventResult> {
    const payloadHash = computeSha256Hex({
      eventType: input.eventType,
      eventSource: input.eventSource,
      eventSubject: input.eventSubject,
      workflowTarget: input.workflowTarget,
      data: input.data,
    });

    const envelope = buildCloudEvent<Record<string, unknown>>(
      input.eventType,
      input.eventSource,
      input.eventSubject,
      input.data
    );
    const id = randomUUID();

    const client = await this.clientFactory(input.tenantId);
    try {
      await client.query('BEGIN');

      const existingRes = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f13_cloudevents_outbox
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.tenantId, input.idempotencyKey]
      );

      const existingRow = existingRes.rows[0];
      if (existingRow) {
        await client.query('COMMIT');
        return {
          record: mapRowToRecord(existingRow),
          replayed: true,
        };
      }

      const insertRes = await client.query(
        `
        INSERT INTO public.r14_f13_cloudevents_outbox (
          id,
          tenant_id,
          idempotency_key,
          payload_hash,
          event_type,
          event_source,
          event_subject,
          workflow_target,
          cloudevent_envelope,
          dispatch_status,
          attempt_count,
          version
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending', 0, 1)
        ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
        RETURNING ${SELECT_COLUMNS}
        `,
        [
          id,
          input.tenantId,
          input.idempotencyKey,
          payloadHash,
          input.eventType,
          input.eventSource,
          input.eventSubject,
          input.workflowTarget,
          JSON.stringify(envelope),
        ]
      );

      const insertedRow = insertRes.rows[0];
      if (insertedRow) {
        await client.query('COMMIT');
        return {
          record: mapRowToRecord(insertedRow),
          replayed: false,
        };
      }

      const racedRes = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f13_cloudevents_outbox
        WHERE tenant_id = $1
          AND idempotency_key = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [input.tenantId, input.idempotencyKey]
      );

      await client.query('COMMIT');

      const racedRow = racedRes.rows[0];
      if (!racedRow) {
        throw new Error(
          'Outbox enqueue conflict resolved without an active record.'
        );
      }

      return {
        record: mapRowToRecord(racedRow),
        replayed: true,
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure so original database error propagates
      }
      throw error;
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<CloudEventOutboxRecord[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f13_cloudevents_outbox
        WHERE tenant_id = $1
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT $2
        `,
        [tenantId, safeLimit]
      );
      return res.rows.map(mapRowToRecord);
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<CloudEventOutboxRecord | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        SELECT ${SELECT_COLUMNS}
        FROM public.r14_f13_cloudevents_outbox
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        LIMIT 1
        `,
        [tenantId, id]
      );
      const row = res.rows[0];
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateCloudEventOutboxInput
  ): Promise<CloudEventOutboxRecord | null> {
    const hasLastError = input.lastError !== undefined;
    const hasDispatchedAt = input.dispatchedAt !== undefined;

    const client = await this.clientFactory(input.tenantId);
    try {
      const res = await client.query(
        `
        UPDATE public.r14_f13_cloudevents_outbox
        SET
          dispatch_status = COALESCE($4, dispatch_status),
          attempt_count = COALESCE($5, attempt_count),
          last_error = CASE WHEN $6::boolean THEN $7 ELSE last_error END,
          workflow_target = COALESCE($8, workflow_target),
          dispatched_at = CASE WHEN $9::boolean THEN $10::timestamptz ELSE dispatched_at END,
          version = version + 1,
          updated_at = NOW()
        WHERE tenant_id = $1
          AND id = $2
          AND version = $3
          AND deleted_at IS NULL
        RETURNING ${SELECT_COLUMNS}
        `,
        [
          input.tenantId,
          input.id,
          input.expectedVersion,
          input.dispatchStatus ?? null,
          input.attemptCount ?? null,
          hasLastError,
          input.lastError ?? null,
          input.workflowTarget ?? null,
          hasDispatchedAt,
          input.dispatchedAt ?? null,
        ]
      );
      const row = res.rows[0];
      return row ? mapRowToRecord(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `
        UPDATE public.r14_f13_cloudevents_outbox
        SET
          deleted_at = NOW(),
          updated_at = NOW(),
          version = version + 1
        WHERE tenant_id = $1
          AND id = $2
          AND deleted_at IS NULL
        RETURNING id
        `,
        [tenantId, id]
      );
      return (res.rowCount ?? res.rows.length) > 0;
    } finally {
      client.release?.();
    }
  }
}
