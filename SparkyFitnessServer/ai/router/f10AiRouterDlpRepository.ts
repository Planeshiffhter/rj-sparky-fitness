import { getClient } from '../../db/poolManager.js';
import {
  computeSha256Hex,
  type DbClientFactory,
  type DbClientLike,
} from '../../core/prod/batch1Runtime.js';

export interface F10AiRoutingTraceRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  task_type: string;
  sanitized_prompt: string;
  pii_redaction_count: number;
  pii_categories: string[];
  selected_model: string;
  latency_budget_ms: number;
  max_cost_microusd: number;
  estimated_cost_microusd: number;
  degraded_fallback: boolean;
  status: string;
  version: number;
  metadata_json: Record<string, unknown>;
  audit_checksum: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAiRoutingTraceInput {
  tenantId: string;
  idempotencyKey: string;
  taskType: string;
  sanitizedPrompt: string;
  piiRedactionCount: number;
  piiCategories: string[];
  selectedModel: string;
  latencyBudgetMs: number;
  maxCostMicrousd: number;
  estimatedCostMicrousd: number;
  degradedFallback: boolean;
  status: string;
  metadataJson: Record<string, unknown>;
  auditChecksum?: string;
}

export interface UpdateAiRoutingTraceInput {
  id: string;
  tenantId: string;
  expectedVersion: number;
  status?: string;
  selectedModel?: string;
  metadataJson?: Record<string, unknown>;
  auditChecksum: string;
}

export interface PiiRedactionResult {
  sanitized: string;
  redactions: number;
  categories: string[];
}

export interface ParetoModelSelection {
  model: string;
  estimatedCostMicrousd: number;
  degradedFallback: boolean;
}

interface ModelCatalogEntry {
  model: string;
  latencyMs: number;
  estimatedCostMicrousd: number;
  qualityRank: number;
  highComplexityPreferred: boolean;
}

const MODEL_PARETO_CATALOG: readonly ModelCatalogEntry[] = [
  {
    model: 'gemini-2.5-pro',
    latencyMs: 1800,
    estimatedCostMicrousd: 4500,
    qualityRank: 3,
    highComplexityPreferred: true,
  },
  {
    model: 'gemini-2.5-flash',
    latencyMs: 650,
    estimatedCostMicrousd: 900,
    qualityRank: 2,
    highComplexityPreferred: false,
  },
  {
    model: 'gemini-2.5-flash-lite',
    latencyMs: 220,
    estimatedCostMicrousd: 180,
    qualityRank: 1,
    highComplexityPreferred: false,
  },
];

const HIGH_COMPLEXITY_TASKS = new Set<string>([
  'reasoning',
  'clinical',
  'code',
  'analysis',
]);

const API_KEY_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|pk_(?:live|test)_[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|sf_[A-Za-z0-9_-]{16,})\b/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/g;
const PHONE_PATTERN =
  /\b(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/g;

/**
 * Pure deterministic DLP PII redactor.
 * Redacts API keys, emails, SSNs, and phone numbers before any persistence or model dispatch.
 */
export function redactSensitivePii(text: string): PiiRedactionResult {
  let sanitized = text;
  let redactions = 0;
  const categories = new Set<string>();

  const applyRule = (
    pattern: RegExp,
    replacement: string,
    category: string
  ): void => {
    sanitized = sanitized.replace(pattern, () => {
      redactions += 1;
      categories.add(category);
      return replacement;
    });
  };

  applyRule(API_KEY_PATTERN, '[REDACTED_API_KEY]', 'api_key');
  applyRule(EMAIL_PATTERN, '[REDACTED_EMAIL]', 'email');
  applyRule(SSN_PATTERN, '[REDACTED_SSN]', 'ssn');
  applyRule(PHONE_PATTERN, '[REDACTED_PHONE]', 'phone');

  return {
    sanitized,
    redactions,
    categories: Array.from(categories),
  };
}

/**
 * Pure deterministic Pareto-frontier model selector.
 * Chooses the best quality model within latency and cost budgets, falling back
 * to the ultra-low-cost tier with degradedFallback=true when budgets cannot be met.
 */
export function selectParetoModel(
  taskType: string,
  latencyBudgetMs: number,
  maxCostMicrousd: number
): ParetoModelSelection {
  const normalizedTask = taskType.trim().toLowerCase();
  const isHighComplexity = HIGH_COMPLEXITY_TASKS.has(normalizedTask);

  const feasible = MODEL_PARETO_CATALOG.filter(
    (entry) =>
      entry.latencyMs <= latencyBudgetMs &&
      entry.estimatedCostMicrousd <= maxCostMicrousd
  );

  if (feasible.length === 0) {
    return {
      model: 'gemini-2.5-flash-lite',
      estimatedCostMicrousd: 180,
      degradedFallback: true,
    };
  }

  if (isHighComplexity) {
    const sorted = [...feasible].sort((a, b) => b.qualityRank - a.qualityRank);
    const chosen = sorted[0];
    return {
      model: chosen.model,
      estimatedCostMicrousd: chosen.estimatedCostMicrousd,
      degradedFallback: false,
    };
  }

  const balanced = feasible.find((entry) => !entry.highComplexityPreferred);
  const chosen = balanced ?? feasible[0];
  return {
    model: chosen.model,
    estimatedCostMicrousd: chosen.estimatedCostMicrousd,
    degradedFallback: false,
  };
}

function normalizeTraceRow(raw: Record<string, unknown>): F10AiRoutingTraceRow {
  const rawCategories = raw.pii_categories;
  let categories: string[] = [];
  if (Array.isArray(rawCategories)) {
    categories = rawCategories.filter(
      (item): item is string => typeof item === 'string'
    );
  } else if (typeof rawCategories === 'string') {
    try {
      const parsed = JSON.parse(rawCategories) as unknown;
      if (Array.isArray(parsed)) {
        categories = parsed.filter(
          (item): item is string => typeof item === 'string'
        );
      }
    } catch {
      categories = [];
    }
  }

  const rawMeta = raw.metadata_json;
  let metadataJson: Record<string, unknown> = {};
  if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    metadataJson = rawMeta as Record<string, unknown>;
  } else if (typeof rawMeta === 'string') {
    try {
      const parsed = JSON.parse(rawMeta) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadataJson = parsed as Record<string, unknown>;
      }
    } catch {
      metadataJson = {};
    }
  }

  return {
    id: String(raw.id),
    tenant_id: String(raw.tenant_id),
    idempotency_key: String(raw.idempotency_key),
    task_type: String(raw.task_type),
    sanitized_prompt: String(raw.sanitized_prompt),
    pii_redaction_count: Number(raw.pii_redaction_count ?? 0),
    pii_categories: categories,
    selected_model: String(raw.selected_model),
    latency_budget_ms: Number(raw.latency_budget_ms ?? 0),
    max_cost_microusd: Number(raw.max_cost_microusd ?? 0),
    estimated_cost_microusd: Number(raw.estimated_cost_microusd ?? 0),
    degraded_fallback: Boolean(raw.degraded_fallback),
    status: String(raw.status),
    version: Number(raw.version ?? 1),
    metadata_json: metadataJson,
    audit_checksum: String(raw.audit_checksum),
    deleted_at: raw.deleted_at === null ? null : String(raw.deleted_at),
    created_at: String(raw.created_at),
    updated_at: String(raw.updated_at),
  };
}

const TRACE_COLUMNS = `
  id, tenant_id, idempotency_key, task_type, sanitized_prompt,
  pii_redaction_count, pii_categories, selected_model,
  latency_budget_ms, max_cost_microusd, estimated_cost_microusd,
  degraded_fallback, status, version, metadata_json, audit_checksum,
  deleted_at, created_at, updated_at
`;

export class F10AiRouterDlpRepository {
  private readonly clientFactory: DbClientFactory;

  public constructor(clientFactory?: DbClientFactory) {
    this.clientFactory =
      clientFactory ??
      (async (tenantId: string) =>
        (await getClient(tenantId)) as unknown as DbClientLike);
  }

  public async createOrReplayTrace(
    input: CreateAiRoutingTraceInput
  ): Promise<{ row: F10AiRoutingTraceRow; replayed: boolean }> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const existing = await client.query(
        `SELECT ${TRACE_COLUMNS}
         FROM public.r14_f10_ai_routing_traces
         WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [input.tenantId, input.idempotencyKey]
      );
      if (existing.rows[0]) {
        return {
          row: normalizeTraceRow(existing.rows[0]),
          replayed: true,
        };
      }

      const checksum =
        input.auditChecksum ??
        computeSha256Hex({
          tenantId: input.tenantId,
          idempotencyKey: input.idempotencyKey,
          taskType: input.taskType,
          sanitizedPrompt: input.sanitizedPrompt,
          piiRedactionCount: input.piiRedactionCount,
          piiCategories: input.piiCategories,
          selectedModel: input.selectedModel,
          estimatedCostMicrousd: input.estimatedCostMicrousd,
          degradedFallback: input.degradedFallback,
        });

      const inserted = await client.query(
        `INSERT INTO public.r14_f10_ai_routing_traces
           (tenant_id, idempotency_key, task_type, sanitized_prompt,
            pii_redaction_count, pii_categories, selected_model,
            latency_budget_ms, max_cost_microusd, estimated_cost_microusd,
            degraded_fallback, status, version, metadata_json, audit_checksum)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, 1, $13::jsonb, $14)
         RETURNING ${TRACE_COLUMNS}`,
        [
          input.tenantId,
          input.idempotencyKey,
          input.taskType,
          input.sanitizedPrompt,
          input.piiRedactionCount,
          JSON.stringify(input.piiCategories),
          input.selectedModel,
          input.latencyBudgetMs,
          input.maxCostMicrousd,
          input.estimatedCostMicrousd,
          input.degradedFallback,
          input.status,
          JSON.stringify(input.metadataJson),
          checksum,
        ]
      );
      return {
        row: normalizeTraceRow(inserted.rows[0]),
        replayed: false,
      };
    } finally {
      client.release?.();
    }
  }

  public async listByTenant(
    tenantId: string,
    limit = 50
  ): Promise<F10AiRoutingTraceRow[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT ${TRACE_COLUMNS}
         FROM public.r14_f10_ai_routing_traces
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows.map((row) => normalizeTraceRow(row));
    } finally {
      client.release?.();
    }
  }

  public async getById(
    tenantId: string,
    id: string
  ): Promise<F10AiRoutingTraceRow | null> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `SELECT ${TRACE_COLUMNS}
         FROM public.r14_f10_ai_routing_traces
         WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
         LIMIT 1`,
        [id, tenantId]
      );
      const row = res.rows[0];
      return row ? normalizeTraceRow(row) : null;
    } finally {
      client.release?.();
    }
  }

  public async updateWithOptimisticLock(
    input: UpdateAiRoutingTraceInput
  ): Promise<F10AiRoutingTraceRow | null> {
    const client = await this.clientFactory(input.tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f10_ai_routing_traces
         SET status = COALESCE($4, status),
             selected_model = COALESCE($5, selected_model),
             metadata_json = COALESCE($6::jsonb, metadata_json),
             audit_checksum = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND version = $3 AND deleted_at IS NULL
         RETURNING ${TRACE_COLUMNS}`,
        [
          input.id,
          input.tenantId,
          input.expectedVersion,
          input.status ?? null,
          input.selectedModel ?? null,
          input.metadataJson ? JSON.stringify(input.metadataJson) : null,
          input.auditChecksum,
        ]
      );
      const updated = res.rows[0];
      return updated ? normalizeTraceRow(updated) : null;
    } finally {
      client.release?.();
    }
  }

  public async softDelete(tenantId: string, id: string): Promise<boolean> {
    const client = await this.clientFactory(tenantId);
    try {
      const res = await client.query(
        `UPDATE public.r14_f10_ai_routing_traces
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
