import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  buildCloudEvent,
  computeSha256Hex,
  TenantResilienceController,
  writeSseEvents,
  type DbClientFactory,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';
import {
  F12McpContractRepository,
  type McpApprovalStatus,
  type McpExecutionStatus,
} from '../../api/mcp/f12McpContractRepository.js';

export const F12_CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.typed_mcp_server_tool_schema_contract.v1';
export const F12_CLOUD_EVENT_SOURCE = '/api/v2/mcp-contract';

interface FieldRule {
  type: 'string' | 'number' | 'boolean';
  required?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  enumValues?: readonly string[];
}

export interface McpToolSchemaContract {
  toolName: string;
  version: string;
  description: string;
  requiresHumanApproval: boolean;
  properties: Record<string, FieldRule>;
}

export const MCP_TOOL_SCHEMA_CONTRACTS: Readonly<
  Record<string, McpToolSchemaContract>
> = {
  'fitness.log_workout': {
    toolName: 'fitness.log_workout',
    version: '1.0.0',
    description:
      'Log a structured workout session for the authenticated tenant.',
    requiresHumanApproval: false,
    properties: {
      exercise_name: {
        type: 'string',
        required: true,
        minLength: 1,
        maxLength: 120,
      },
      duration_minutes: {
        type: 'number',
        required: true,
        min: 1,
        max: 600,
      },
      calories_burned: {
        type: 'number',
        required: false,
        min: 0,
        max: 10000,
      },
      intensity: {
        type: 'string',
        required: false,
        enumValues: ['low', 'moderate', 'high'],
      },
    },
  },
  'nutrition.log_meal': {
    toolName: 'nutrition.log_meal',
    version: '1.0.0',
    description: 'Log a meal entry with validated macronutrient values.',
    requiresHumanApproval: false,
    properties: {
      meal_name: {
        type: 'string',
        required: true,
        minLength: 1,
        maxLength: 120,
      },
      calories: {
        type: 'number',
        required: true,
        min: 0,
        max: 10000,
      },
      protein_grams: {
        type: 'number',
        required: false,
        min: 0,
        max: 1000,
      },
      carbs_grams: {
        type: 'number',
        required: false,
        min: 0,
        max: 1000,
      },
      fat_grams: {
        type: 'number',
        required: false,
        min: 0,
        max: 500,
      },
    },
  },
  'coaching.adjust_macro_targets': {
    toolName: 'coaching.adjust_macro_targets',
    version: '1.0.0',
    description:
      'Propose a macro target change requiring explicit human-in-the-loop approval.',
    requiresHumanApproval: true,
    properties: {
      target_calories: {
        type: 'number',
        required: true,
        min: 800,
        max: 10000,
      },
      reason: {
        type: 'string',
        required: true,
        minLength: 3,
        maxLength: 500,
      },
      protein_grams: {
        type: 'number',
        required: false,
        min: 20,
        max: 600,
      },
      effective_date: {
        type: 'string',
        required: false,
        minLength: 8,
        maxLength: 32,
      },
    },
  },
  'account.export_health_data': {
    toolName: 'account.export_health_data',
    version: '1.0.0',
    description:
      'Request a scoped health-data export requiring human-in-the-loop approval.',
    requiresHumanApproval: true,
    properties: {
      format: {
        type: 'string',
        required: true,
        enumValues: ['json', 'csv'],
      },
      scope: {
        type: 'string',
        required: true,
        enumValues: ['workouts', 'nutrition', 'all'],
      },
      include_notes: {
        type: 'boolean',
        required: false,
      },
    },
  },
};

export interface F12McpContractRouterDeps {
  repository?: F12McpContractRepository;
  dbClientFactory?: DbClientFactory;
  authOptions?: ProdAuthGuardOptions;
  resilience?: TenantResilienceController;
}

interface ValidatedInvocationPayload {
  contract: McpToolSchemaContract;
  args: Record<string, unknown>;
  requiresHumanApproval: boolean;
  schemaHash: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateToolInvocationBody(
  body: unknown
):
  | { ok: true; value: ValidatedInvocationPayload }
  | { ok: false; code: string; message: string; details: string[] } {
  if (!isPlainRecord(body)) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: 'Request body must be a JSON object.',
      details: ['body must be an object'],
    };
  }

  const toolName =
    typeof body.tool_name === 'string' ? body.tool_name.trim() : '';
  if (!toolName) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: 'tool_name is required.',
      details: ['tool_name must be a non-empty string'],
    };
  }

  const contract = MCP_TOOL_SCHEMA_CONTRACTS[toolName];
  if (!contract) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: `Unknown MCP tool contract: ${toolName}`,
      details: [
        `tool_name "${toolName}" is not registered in the MCP schema contract`,
      ],
    };
  }

  if (
    body.tool_version !== undefined &&
    (typeof body.tool_version !== 'string' ||
      body.tool_version.trim() !== contract.version)
  ) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: `Unsupported tool_version for ${toolName}. Expected ${contract.version}.`,
      details: [`tool_version must equal "${contract.version}"`],
    };
  }

  const rawArgs =
    body.arguments !== undefined ? body.arguments : body.input_payload;
  if (!isPlainRecord(rawArgs)) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: 'arguments must be a JSON object matching the tool schema.',
      details: ['arguments must be a plain object'],
    };
  }

  const details: string[] = [];
  const allowedKeys = new Set(Object.keys(contract.properties));
  for (const key of Object.keys(rawArgs)) {
    if (!allowedKeys.has(key)) {
      details.push(`unexpected property "${key}" is not allowed by schema`);
    }
  }

  const sanitizedArgs: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(contract.properties)) {
    const val = rawArgs[field];
    if (val === undefined || val === null) {
      if (rule.required) {
        details.push(`missing required property "${field}"`);
      }
      continue;
    }

    if (rule.type === 'string') {
      if (typeof val !== 'string') {
        details.push(`property "${field}" must be a string`);
        continue;
      }
      const trimmed = val.trim();
      if (rule.minLength !== undefined && trimmed.length < rule.minLength) {
        details.push(
          `property "${field}" length must be at least ${rule.minLength}`
        );
        continue;
      }
      if (rule.maxLength !== undefined && trimmed.length > rule.maxLength) {
        details.push(
          `property "${field}" length must be at most ${rule.maxLength}`
        );
        continue;
      }
      if (rule.enumValues && !rule.enumValues.includes(trimmed)) {
        details.push(
          `property "${field}" must be one of: ${rule.enumValues.join(', ')}`
        );
        continue;
      }
      sanitizedArgs[field] = trimmed;
    } else if (rule.type === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        details.push(`property "${field}" must be a finite number`);
        continue;
      }
      if (rule.min !== undefined && val < rule.min) {
        details.push(`property "${field}" must be >= ${rule.min}`);
        continue;
      }
      if (rule.max !== undefined && val > rule.max) {
        details.push(`property "${field}" must be <= ${rule.max}`);
        continue;
      }
      sanitizedArgs[field] = val;
    } else if (rule.type === 'boolean') {
      if (typeof val !== 'boolean') {
        details.push(`property "${field}" must be a boolean`);
        continue;
      }
      sanitizedArgs[field] = val;
    }
  }

  if (details.length > 0) {
    return {
      ok: false,
      code: 'INVALID_TOOL_SCHEMA',
      message: `Tool arguments failed schema validation for ${toolName}.`,
      details,
    };
  }

  const explicitApproval =
    typeof body.require_approval === 'boolean' ? body.require_approval : false;
  const requiresHumanApproval =
    contract.requiresHumanApproval || explicitApproval;

  const schemaHash = computeSha256Hex({
    toolName: contract.toolName,
    version: contract.version,
    properties: contract.properties,
  });

  return {
    ok: true,
    value: {
      contract,
      args: sanitizedArgs,
      requiresHumanApproval,
      schemaHash,
    },
  };
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: {
      code,
      message,
      ...(extra ?? {}),
    },
  });
}

export function createF12McpContractRouter(
  deps?: F12McpContractRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ?? new F12McpContractRepository(deps?.dbClientFactory);
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard(deps?.authOptions);
  const writeGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requireWriteAccess: true,
  });

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const enforceTenantResilience = (
    req: AuthenticatedProdRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const tenantId = req.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.setHeader('Retry-After', '1');
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant rate limit exceeded for MCP tool contract endpoint.'
      );
      return;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant MCP contract circuit breaker is open; operating in degraded mode.',
        { degraded: true }
      );
      return;
    }
    next();
  };

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F12',
      contract: 'typed-mcp-server-tool-schema-contract',
      routes: [
        '/api/v2/mcp-contract',
        '/api/v2/rj_sparky_fitness/typed-mcp-server-tool-schema-contract',
      ],
      tools: Object.values(MCP_TOOL_SCHEMA_CONTRACTS).map((c) => ({
        tool_name: c.toolName,
        version: c.version,
        requires_human_approval: c.requiresHumanApproval,
      })),
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/invocations',
    readGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal!.tenantId;
      const rawLimit =
        typeof req.query.limit === 'string'
          ? Number.parseInt(req.query.limit, 10)
          : 50;
      const limit = Number.isFinite(rawLimit) ? rawLimit : 50;

      try {
        const invocations = await repository.listByTenant(tenantId, limit);
        res.status(200).json({
          invocations,
          count: invocations.length,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to list MCP tool invocations.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.get(
    '/invocations/:id',
    readGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Invocation id is required.');
        return;
      }

      try {
        const invocation = await repository.getById(tenantId, id);
        if (!invocation) {
          sendError(res, 404, 'NOT_FOUND', 'MCP tool invocation not found.');
          return;
        }
        res.status(200).json({ invocation });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to fetch MCP tool invocation.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.post(
    '/invocations',
    writeGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const principal = req.prodPrincipal!;
      const tenantId = principal.tenantId;
      const validation = validateToolInvocationBody(req.body);
      if (!validation.ok) {
        sendError(res, 400, validation.code, validation.message, {
          details: validation.details,
        });
        return;
      }

      const { contract, args, requiresHumanApproval, schemaHash } =
        validation.value;
      const approvalStatus: McpApprovalStatus = requiresHumanApproval
        ? 'pending_approval'
        : 'not_required';
      const executionStatus: McpExecutionStatus = requiresHumanApproval
        ? 'awaiting_approval'
        : 'completed';
      const outputPayload: Record<string, unknown> | null =
        requiresHumanApproval
          ? null
          : {
              accepted: true,
              tool_name: contract.toolName,
              tool_version: contract.version,
              validated: true,
            };

      const idempotencyKeyHeader = req.header('idempotency-key');
      const idempotencyKey =
        idempotencyKeyHeader && idempotencyKeyHeader.trim().length > 0
          ? idempotencyKeyHeader.trim()
          : null;

      const requestHash = computeSha256Hex({
        tenantId,
        toolName: contract.toolName,
        toolVersion: contract.version,
        args,
      });

      const cloudEvent = buildCloudEvent(
        F12_CLOUD_EVENT_TYPE,
        F12_CLOUD_EVENT_SOURCE,
        tenantId,
        {
          tool_name: contract.toolName,
          tool_version: contract.version,
          schema_hash: schemaHash,
          approval_status: approvalStatus,
          execution_status: executionStatus,
          idempotency_key: idempotencyKey,
        }
      );

      try {
        const { record, replayed } = await repository.createOrReplayInvocation({
          tenantId,
          actorId: principal.actorId,
          toolName: contract.toolName,
          toolVersion: contract.version,
          schemaHash,
          inputPayload: args,
          outputPayload,
          requiresHumanApproval,
          approvalStatus,
          executionStatus,
          idempotencyKey,
          requestHash,
          cloudEventId: cloudEvent.id,
        });

        if (replayed) {
          res.setHeader('X-Idempotent-Replay', 'true');
        }
        res.status(replayed ? 200 : 201).json({
          invocation: record,
          replayed,
          cloud_event: cloudEvent,
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to persist MCP tool invocation.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.patch(
    '/invocations/:id',
    writeGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const principal = req.prodPrincipal!;
      const tenantId = principal.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Invocation id is required.');
        return;
      }

      if (!isPlainRecord(req.body)) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'PATCH body must be a JSON object.'
        );
        return;
      }

      const expectedVersion = req.body.expected_version;
      if (
        typeof expectedVersion !== 'number' ||
        !Number.isInteger(expectedVersion) ||
        expectedVersion < 1
      ) {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'expected_version must be a positive integer.'
        );
        return;
      }

      const nextApprovalRaw = req.body.approval_status;
      if (nextApprovalRaw !== 'approved' && nextApprovalRaw !== 'rejected') {
        sendError(
          res,
          400,
          'INVALID_PAYLOAD',
          'approval_status must be "approved" or "rejected".'
        );
        return;
      }

      const approvalReason =
        typeof req.body.approval_reason === 'string'
          ? req.body.approval_reason.trim()
          : null;
      const customOutput = isPlainRecord(req.body.output_payload)
        ? req.body.output_payload
        : null;

      try {
        const existing = await repository.getById(tenantId, id);
        if (!existing) {
          sendError(res, 404, 'NOT_FOUND', 'MCP tool invocation not found.');
          return;
        }

        if (existing.version !== expectedVersion) {
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            `Optimistic lock conflict: expected version ${expectedVersion}, current version is ${existing.version}.`
          );
          return;
        }

        if (existing.approval_status !== 'pending_approval') {
          sendError(
            res,
            409,
            'INVALID_APPROVAL_TRANSITION',
            `Cannot transition approval_status from "${existing.approval_status}" to "${nextApprovalRaw}".`
          );
          return;
        }

        const nextExecution: McpExecutionStatus =
          nextApprovalRaw === 'approved' ? 'completed' : 'rejected';
        const resolvedOutput: Record<string, unknown> | null =
          customOutput ??
          (nextApprovalRaw === 'approved'
            ? {
                accepted: true,
                approved_by: principal.actorId,
                tool_name: existing.tool_name,
                tool_version: existing.tool_version,
              }
            : {
                accepted: false,
                rejected_by: principal.actorId,
                reason: approvalReason,
              });

        const updated = await repository.updateWithOptimisticLock({
          tenantId,
          id,
          expectedVersion,
          approvalStatus: nextApprovalRaw,
          executionStatus: nextExecution,
          approvedBy: principal.actorId,
          approvalReason,
          outputPayload: resolvedOutput,
        });

        if (!updated) {
          sendError(
            res,
            409,
            'VERSION_CONFLICT',
            'Optimistic lock conflict while updating MCP tool invocation.'
          );
          return;
        }

        const cloudEvent = buildCloudEvent(
          F12_CLOUD_EVENT_TYPE,
          F12_CLOUD_EVENT_SOURCE,
          tenantId,
          {
            invocation_id: updated.id,
            tool_name: updated.tool_name,
            approval_status: updated.approval_status,
            execution_status: updated.execution_status,
            version: updated.version,
          }
        );

        res.status(200).json({
          invocation: updated,
          cloud_event: cloudEvent,
        });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to update MCP tool invocation.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.delete(
    '/invocations/:id',
    writeGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Invocation id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(tenantId, id);
        if (!deleted) {
          sendError(res, 404, 'NOT_FOUND', 'MCP tool invocation not found.');
          return;
        }
        res.status(200).json({ deleted: true, id });
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to delete MCP tool invocation.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  router.get(
    '/invocations/:id/stream',
    readGuard,
    enforceTenantResilience,
    async (req: AuthenticatedProdRequest, res: Response): Promise<void> => {
      const tenantId = req.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendError(res, 400, 'INVALID_ID', 'Invocation id is required.');
        return;
      }

      try {
        const invocation = await repository.getById(tenantId, id);
        if (!invocation) {
          sendError(res, 404, 'NOT_FOUND', 'MCP tool invocation not found.');
          return;
        }

        const cloudEvent = buildCloudEvent(
          F12_CLOUD_EVENT_TYPE,
          F12_CLOUD_EVENT_SOURCE,
          tenantId,
          {
            invocation_id: invocation.id,
            tool_name: invocation.tool_name,
            tool_version: invocation.tool_version,
            approval_status: invocation.approval_status,
            execution_status: invocation.execution_status,
            version: invocation.version,
          }
        );

        writeSseEvents(res, [
          { event: 'invocation.snapshot', data: invocation },
          { event: 'cloudevent', data: cloudEvent },
          {
            event: 'stream.complete',
            data: {
              id: invocation.id,
              approval_status: invocation.approval_status,
              execution_status: invocation.execution_status,
            },
          },
        ]);
      } catch {
        resilience.recordFailure(tenantId);
        sendError(
          res,
          503,
          'SERVICE_DEGRADED',
          'Unable to stream MCP tool invocation.',
          { degraded: resilience.isTenantDegraded(tenantId) }
        );
      }
    }
  );

  return router;
}

export default createF12McpContractRouter();
