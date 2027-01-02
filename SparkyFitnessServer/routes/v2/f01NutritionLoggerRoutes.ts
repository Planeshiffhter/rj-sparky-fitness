import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
import { createOnce } from '../../core/prod/createOnce.js';
import { barcodeValueSchema } from '@workspace/shared';
import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
  type AuthDbExecutor,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  computeSha256Hex,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import { F01NutritionRepository } from '../../core/ai/f01NutritionRepository.js';

export const F01CreateNutritionLogSchema = z.object({
  barcode: barcodeValueSchema.nullable().optional(),
  diary: z
    .object({
      day: z.iso.date(),
      meal: z.enum(['breakfast', 'lunch', 'dinner', 'snacks']),
    })
    .optional(),
  meal_name: z.string().trim().min(1).max(255),
  calories: z.number().nonnegative().max(25000),
  protein_g: z.number().nonnegative().max(1000),
  carbs_g: z.number().nonnegative().max(2000),
  fat_g: z.number().nonnegative().max(1000),
  tokens_consumed: z.number().int().min(1).max(10000).default(10),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const F01UpdateNutritionLogSchema = z.object({
  expected_version: z.number().int().positive(),
  meal_name: z.string().trim().min(1).max(255).optional(),
  calories: z.number().nonnegative().max(25000).optional(),
  protein_g: z.number().nonnegative().max(1000).optional(),
  carbs_g: z.number().nonnegative().max(2000).optional(),
  fat_g: z.number().nonnegative().max(1000).optional(),
});

export interface F01NutritionRouterDeps {
  repository?: F01NutritionRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

export function createF01NutritionLoggerRouter(
  deps: F01NutritionRouterDeps = {}
): Router {
  const router = Router();
  const repo = deps.repository ?? new F01NutritionRepository();
  const resilience = deps.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
    requiredRoles: ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });

  const handleCreate = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const startedMs = Date.now();
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Per-tenant nutrition logger rate limit exceeded.',
        },
      });
      return;
    }

    if (
      resilience.isCircuitOpen(tenantId) ||
      resilience.isTenantDegraded(tenantId)
    ) {
      res.status(503).json({
        error: {
          code: 'NUTRITION_UNAVAILABLE',
          message: 'Meal logging temporarily unavailable.',
        },
      });
      return;
    }
    const parsed = F01CreateNutritionLogSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const idempotencyKey =
      req.header('idempotency-key')?.trim() || `auto-${randomUUID()}`;
    try {
      const checksum = computeSha256Hex({
        tenantId,
        idempotencyKey,
        ...parsed.data,
      });
      if (idempotencyKey.length > 255) {
        res.status(400).json({
          error: {
            code: 'INVALID_IDEMPOTENCY_KEY',
            message: 'Key exceeds 255 characters.',
          },
        });
        return;
      }
      const { record: created, replayed } = await createOnce(
        'r14_f01_nutrition_logs_tenant_idem_uq',
        () =>
          repo.createLogWithLedger({
            tenantId,
            idempotencyKey,
            barcode: parsed.data.barcode ?? null,
            mealName: parsed.data.meal_name,
            calories: parsed.data.calories,
            proteinG: parsed.data.protein_g,
            carbsG: parsed.data.carbs_g,
            fatG: parsed.data.fat_g,
            tokensConsumed: parsed.data.tokens_consumed,
            payloadJson: parsed.data.metadata ?? {},
            diary: parsed.data.diary,
            auditChecksum: checksum,
          }),
        () => repo.findByIdempotencyKey(tenantId, idempotencyKey, checksum)
      );
      if (!created) {
        res.status(409).json({
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Key belongs to a different or deleted record.',
          },
        });
        return;
      }

      const cloudEvent = buildCloudEvent(
        'com.sparkyfitness.r14.f01.nutrition.logged',
        '/api/v2/nutrition-logger',
        created.id,
        {
          tenant_id: tenantId,
          meal_name: created.meal_name,
          calories: created.calories,
          audit_checksum: created.audit_checksum,
        }
      );

      res.status(replayed ? 200 : 201).json({
        idempotent_replay: replayed,
        data: created,
        cloud_event: cloudEvent,
        latency_ms: Date.now() - startedMs,
      });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(503).json({
        error: {
          code: 'NUTRITION_STORAGE_UNAVAILABLE',
          message: 'Unable to store meal.',
        },
      });
    }
  };

  const handleList = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    const [items, totalTokens] = await Promise.all([
      repo.listLogs(tenantId),
      repo.getTotalUsageTokens(tenantId),
    ]);
    res.status(200).json({
      data: items,
      immutable_usage_tokens: totalTokens,
    });
  };

  const handleGetById = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    const id = String(req.params.id ?? '');
    const row = await repo.getLogById(tenantId, id);
    if (!row) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Nutrition log not found.' },
      });
      return;
    }
    res.status(200).json({ data: row });
  };

  const handleUpdate = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    const id = String(req.params.id ?? '');
    const parsed = F01UpdateNutritionLogSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const checksum = computeSha256Hex({ id, tenantId, ...parsed.data });
    const result = await repo.updateLog({
      id,
      tenantId,
      expectedVersion: parsed.data.expected_version,
      mealName: parsed.data.meal_name,
      calories: parsed.data.calories,
      proteinG: parsed.data.protein_g,
      carbsG: parsed.data.carbs_g,
      fatG: parsed.data.fat_g,
      auditChecksum: checksum,
    });

    if (result.kind === 'NOT_FOUND') {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Nutrition log not found.' },
      });
      return;
    }
    if (result.kind === 'CONFLICT') {
      res.status(409).json({
        error: {
          code: 'VERSION_CONFLICT',
          message: 'Nutrition log version mismatch.',
        },
      });
      return;
    }
    res.status(200).json({ data: result.row });
  };

  const handleDelete = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    const id = String(req.params.id ?? '');
    const deleted = await repo.softDeleteLog(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Nutrition log not found.' },
      });
      return;
    }
    const immutableUsageTokens = await repo.getTotalUsageTokens(tenantId);
    res.status(200).json({
      deleted: true,
      id,
      immutable_usage_tokens: immutableUsageTokens,
    });
  };

  router.get('/healthz', readGuard, (req: AuthenticatedProdRequest, res) => {
    const tenantId = req.prodPrincipal?.tenantId ?? '';
    res.status(200).json({
      feature: 'R14-F01',
      status: resilience.isTenantDegraded(tenantId) ? 'degraded' : 'healthy',
      circuit_open: resilience.isCircuitOpen(tenantId),
    });
  });

  router.get(
    '/stream',
    readGuard,
    async (req: AuthenticatedProdRequest, res) => {
      const tenantId = req.prodPrincipal?.tenantId;
      if (!tenantId) {
        res.sendStatus(401);
        return;
      }
      try {
        const entries = await repo.listProgress(tenantId);
        const degraded = resilience.isTenantDegraded(tenantId);
        streamSnapshot(
          req,
          res,
          'f01',
          [entries, degraded],
          [
            {
              event: 'progress',
              data: {
                feature: 'R14-F01',
                tenant_id: tenantId,
                stage: 'ready',
                degraded,
                count: entries.length,
              },
            },
            { event: 'nutrition.snapshot', data: { entries } },
          ]
        );
      } catch {
        resilience.recordFailure(tenantId);
        res.status(503).json({
          error: {
            code: 'NUTRITION_UNAVAILABLE',
            message: 'Cannot load nutrition progress.',
          },
        });
      }
    }
  );

  router.post('/', writeGuard, handleCreate);
  router.post('/logs', writeGuard, handleCreate);
  router.get('/', readGuard, handleList);
  router.get('/logs', readGuard, handleList);
  router.get('/logs/:id', readGuard, handleGetById);
  router.get('/:id', readGuard, handleGetById);
  router.patch('/logs/:id', writeGuard, handleUpdate);
  router.patch('/:id', writeGuard, handleUpdate);
  router.delete('/logs/:id', writeGuard, handleDelete);
  router.delete('/:id', writeGuard, handleDelete);

  return router;
}

export default createF01NutritionLoggerRouter();

// This feature can render independently on a partially installed workbench.
export const standaloneWorkbench = true;
