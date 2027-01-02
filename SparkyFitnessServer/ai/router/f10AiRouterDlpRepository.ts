import { getClient } from '../../db/poolManager.js';
import { computeSha256Hex } from '../../core/prod/batch1Runtime.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { channel } from 'node:diagnostics_channel';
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
  let sanitized = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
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

  applyRule(
    /\b(?:bearer\s+|(?:password|secret|access_token|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi,
    '[REDACTED_API_KEY]',
    'api_key'
  );
  applyRule(API_KEY_PATTERN, '[REDACTED_API_KEY]', 'api_key');
  // Match structured identifiers before generic phone numbers. The original
  // value is never included in a denial, a trace, or a telemetry event.
  applyRule(
    /\b(?:mrn|medical\s+record(?:\s+(?:number|no|id))?|patient\s+id|health\s+record\s+id)\b[\s:#.=-]*[a-z0-9][a-z0-9./_-]*/gi,
    '[REDACTED_RECORD_ID]',
    'medical_record'
  );
  applyRule(
    /\b(?:d\.?o\.?b\.?|date\s+of\s+birth|born\s+on|birth\s*date)\b[\s:=.-]*(?:\d{1,4}[-/. ](?:[a-z]{3,9}|\d{1,2})[-/. ,]+\d{1,4}|[a-z]{3,9}\s+\d{1,2},?\s+\d{2,4}|\d{6,8})/gi,
    '[REDACTED_DOB]',
    'birth_date'
  );
  applyRule(
    /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g,
    '[REDACTED_ACCOUNT]',
    'payment_card'
  );
  applyRule(
    /\b(?:diagnosis|medication|patient\s+name|prescription|clinical\s+history|medical\s+history|health\s+insurance\s+id)\s*[:=][^\n]*/gi,
    '[REDACTED_HEALTH_DATA]',
    'health_data'
  );
  applyRule(EMAIL_PATTERN, '[REDACTED_EMAIL]', 'email');
  applyRule(SSN_PATTERN, '[REDACTED_SSN]', 'ssn');
  applyRule(PHONE_PATTERN, '[REDACTED_PHONE]', 'phone');
  applyRule(
    /(?<!\d)\+?\d(?:[\s().-]?\d){9,14}(?!\d)/g,
    '[REDACTED_PHONE]',
    'phone'
  );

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

interface RequestData {
  prompt: string;
  task_type: string;
  latency_budget_ms: number;
  max_cost_microusd: number;
}
interface Trace {
  id: string;
  tenant_id: string;
  task_type: string;
  selected_model: string;
  pii_redaction_count: number;
  pii_categories: string[];
  estimated_cost_microusd: number;
  status: string;
  degraded_fallback: boolean;
  version: number;
  metadata_json: Record<string, unknown>;
  audit_checksum: string;
}
const fields = `id,tenant_id,task_type,selected_model,pii_redaction_count,pii_categories,estimated_cost_microusd,
 status,degraded_fallback,version,metadata_json,audit_checksum,created_at,updated_at`;
const traces = 'public.r14_f10_ai_routing_traces';
const telemetry = channel('sparky.r38.routing');
const limits = z.record(z.string(), z.int().min(0).max(1000000000));
const usageSchema = z.object({
  model: z.string().max(128),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().trim().min(1).max(16000) }),
      })
    )
    .min(1),
  usage: z.object({
    prompt_tokens: z.int().nonnegative(),
    completion_tokens: z.int().nonnegative(),
    cost_microusd: z.int().nonnegative(),
  }),
});
function configuration(tenant: string) {
  try {
    const env = process.env;
    const url = new URL(env.SPARKY_FITNESS_R38_URL ?? '');
    const key = env.SPARKY_FITNESS_R38_TOKEN?.trim();
    if (
      !key ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        ))
    )
      return null;
    const ceilings = limits.parse(
      JSON.parse(env.SPARKY_FITNESS_R38_DAILY_LIMITS ?? '{}')
    );
    const cap = ceilings[tenant];
    if (!cap) return null;
    url.pathname = url.pathname.replace(/\/$/, '') + '/v1/chat/completions';
    return { url, key, cap };
  } catch {
    return null;
  }
}

async function access<T>(tenant: string, run: (db: PoolClient) => Promise<T>) {
  const db = await getClient(tenant);
  try {
    return await run(db);
  } finally {
    db.release();
  }
}
export class ReplayConflict extends Error {}
export class F10AiRouterDlpRepository {
  async createOrReplayTrace(
    tenant: string,
    key: string,
    input: RequestData,
    unavailable: boolean
  ) {
    const started = performance.now();
    const dlp = redactSensitivePii(input.prompt);
    const digest = computeSha256Hex([tenant, input]);
    const config = configuration(tenant);
    // Commit the reservation before any network I/O. A matching concurrent
    // delivery only reads the original trace, even if the gateway is still busy.
    const result = await access(tenant, async (db) => {
      await db.query('BEGIN');
      try {
        await db.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1,10))',
          [tenant]
        );
        const saved = await db.query<Trace & { matches: boolean }>(
          `SELECT ${fields},
 (deleted_at IS NULL AND payload_json->>'request_hash'=$3) AS matches
 FROM ${traces} WHERE tenant_id=$1 AND idempotency_key=$2`,
          [tenant, key, digest]
        );
        if (saved.rows.length) {
          const { matches, ...record } = saved.rows[0];
          if (!matches) throw new ReplayConflict();
          await db.query('COMMIT');
          return { row: record, replayed: true, amount: 0 };
        }
        // Tombstones and unconfirmed deliveries still consume the reserved budget.
        const used = await db.query<{ total: string }>(
          `SELECT COALESCE(sum((payload_json->>'reserved')::bigint),0) AS total FROM ${traces} WHERE tenant_id=$1 AND created_at >= date_trunc('day',now(),'UTC')`,
          [tenant]
        );
        const amount = Math.max(
          0,
          Math.min(
            input.max_cost_microusd,
            (config?.cap ?? 0) - Number(used.rows[0].total)
          )
        );
        const route = selectParetoModel(
          input.task_type,
          input.latency_budget_ms,
          amount
        );
        const blocked =
          input.task_type === 'clinical' ||
          dlp.categories.some(
            (category) => !['email', 'phone'].includes(category)
          );
        const status = blocked
          ? 'blocked'
          : !config || unavailable
            ? 'degraded'
            : route.degradedFallback
              ? 'blocked'
              : 'routing';
        const model = status === 'routing' ? route.model : 'none';
        const reserve = status === 'routing' ? amount : 0;
        const audit = computeSha256Hex([
          digest,
          status,
          model,
          reserve,
          dlp.redactions,
        ]);
        const inserted = await db.query<Trace>(
          `INSERT INTO ${traces}
 (tenant_id,idempotency_key,task_type,selected_model,pii_redaction_count,pii_categories,
 estimated_cost_microusd,latency_budget_ms,max_cost_microusd,degraded_fallback,status,payload_json,audit_checksum)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ${fields}`,
          [
            tenant,
            key,
            input.task_type,
            model,
            dlp.redactions,
            JSON.stringify(dlp.categories),
            reserve ? route.estimatedCostMicrousd : 0,
            input.latency_budget_ms,
            amount,
            status === 'degraded',
            status,
            JSON.stringify({ request_hash: digest, reserved: reserve }),
            audit,
          ]
        );
        await db.query('COMMIT');
        return { row: inserted.rows[0], replayed: false, amount: reserve };
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      }
    });
    if (result.replayed || !config || result.row.status !== 'routing')
      return result;
    const trace = result.row;
    let status = 'degraded',
      reserved = result.amount;
    let metadata: Record<string, unknown> = {};
    let answer: string | undefined;
    try {
      const reply = await fetch(config.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(10000, input.latency_budget_ms)),
        headers: {
          authorization: 'Bearer ' + config.key,
          'content-type': 'application/json',
          'idempotency-key': trace.id,
        },
        body: JSON.stringify({
          model: trace.selected_model,
          messages: [{ role: 'user', content: dlp.sanitized }],
          max_cost_microusd: reserved,
          stream: false,
        }),
      });
      if (!reply.ok) {
        await reply.body?.cancel();
        throw new Error('R38 unavailable');
      }
      if (!reply.body) throw new Error('Empty provider response');
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of reply.body) {
        bytes += chunk.byteLength;
        if (bytes > 262144) throw new Error('Oversized provider response');
        chunks.push(chunk);
      }
      const body = usageSchema.parse(
        JSON.parse(Buffer.concat(chunks).toString('utf8'))
      );
      if (
        body.model !== trace.selected_model ||
        body.usage.cost_microusd > reserved
      )
        throw new Error('Provider exceeded contract');
      reserved = body.usage.cost_microusd;
      metadata = { provider: 'r38', ...body.usage };
      answer = redactSensitivePii(body.choices[0].message.content).sanitized;
      status = 'completed';
    } catch {
      // A timeout is ambiguous. Retain the full reservation and never redispatch.
      metadata = { delivery: 'unconfirmed' };
    }
    const updated = await access(tenant, async (db) =>
      db.query<Trace>(
        `UPDATE ${traces} SET status=$3,metadata_json=$4,
 degraded_fallback=$5,payload_json=jsonb_set(payload_json,'{reserved}',to_jsonb($6::bigint)),audit_checksum=$7,
 version=version+1,updated_at=NOW() WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL AND status='routing' RETURNING ${fields}`,
        [
          tenant,
          trace.id,
          status,
          JSON.stringify(metadata),
          status === 'degraded',
          reserved,
          computeSha256Hex([trace.audit_checksum, metadata, status]),
        ]
      )
    );
    if (!updated.rowCount) throw new ReplayConflict();
    telemetry.publish({
      status,
      redactions: dlp.redactions,
      durationMs: performance.now() - started,
    });
    return { row: updated.rows[0], replayed: false, answer };
  }
  async getById(tenant: string, id: string) {
    return access(
      tenant,
      async (db) =>
        (
          await db.query<Trace>(
            `SELECT ${fields} FROM ${traces} WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`,
            [tenant, id]
          )
        ).rows[0] ?? null
    );
  }
  async listByTenant(tenant: string, limit: number) {
    return access(
      tenant,
      async (db) =>
        (
          await db.query<Trace>(
            `SELECT ${fields} FROM ${traces} WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT $2`,
            [tenant, limit]
          )
        ).rows
    );
  }
  async review(tenant: string, id: string, version: number) {
    return access(
      tenant,
      async (db) =>
        (
          await db.query<Trace>(
            `UPDATE ${traces} SET version=version+1,updated_at=NOW(),
 metadata_json=metadata_json||'{"reviewed":true}'::jsonb,audit_checksum=encode(sha256(convert_to(audit_checksum||':review:'||version::text,'UTF8')),'hex')
 WHERE tenant_id=$1 AND id=$2 AND version=$3 AND status<>'routing' AND deleted_at IS NULL RETURNING ${fields}`,
            [tenant, id, version]
          )
        ).rows[0]
    );
  }
  async softDelete(tenant: string, id: string) {
    return access(tenant, async (db) =>
      Boolean(
        (
          await db.query(
            `UPDATE ${traces} SET deleted_at=NOW(),updated_at=NOW(),version=version+1,
 sanitized_prompt=NULL,metadata_json='{}' WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL`,
            [tenant, id]
          )
        ).rowCount
      )
    );
  }
}
