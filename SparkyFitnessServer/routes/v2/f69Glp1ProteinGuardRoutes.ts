import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';
import {
  F69Glp1ProteinGuardRepository,
  F69_PROTEIN_FLOOR_G_PER_KG,
} from '../../nutrition/glp1/f69Glp1ProteinGuardRepository.js';

export const F69CreateGuardSchema = z.object({
  protein_g_per_kg: z.number().min(0).max(10),
  resistance_sessions_per_week: z.number().int().min(0).max(14).default(3),
  non_prescribing_wellness_only: z.boolean().optional(),
  r38_low_appetite_meals_enabled: z.boolean().default(true),
  contains_prescription_advice: z.boolean().optional().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F69UpdateGuardSchema = z.object({
  expected_version: z.number().int().min(1),
  protein_g_per_kg: z.number().min(0).max(10).optional(),
  resistance_sessions_per_week: z.number().int().min(0).max(14).optional(),
  r38_low_appetite_meals_enabled: z.boolean().optional(),
  status: z.enum(['compliant', 'protein_alert', 'archived']).optional(),
});

export interface F69RouterDeps {
  repository?: F69Glp1ProteinGuardRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF69Glp1ProteinGuardRouter(
  deps: F69RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F69Glp1ProteinGuardRepository();
  const resilience =
    deps.resilience ??
    new TenantResilienceController({
      maxTokens: 120,
      failureThreshold: 5,
      windowMs: 30_000,
    });
  const authGuard = createProdAuthGuard(deps.authOptions);

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      feature: 'R14-F69',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.glp1_protein_guard.v1',
      sla_target: '> 1.6 g/kg protein hit',
      boundary: 'non_prescribing_wellness_only',
    });
  });

  router.use(authGuard);

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 10);
    writeSseEvents(res, [
      {
        event: 'glp1_protein_guard_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          protein_floor_g_per_kg: F69_PROTEIN_FLOOR_G_PER_KG,
          boundary: 'non_prescribing_wellness_only',
          items,
        },
      },
    ]);
  });

  router.get('/', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'GLP-1 protein guard circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const limit = Number(req.query.limit ?? 50);
    try {
      const items = await repo.listByTenant(
        tenantId,
        Number.isFinite(limit) ? limit : 50
      );
      resilience.setTenantDegraded(tenantId, false);
      res.status(200).json({ items, count: items.length });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
      });
    }
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'GLP-1 protein guard record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.protein_g_per_kg) > F69_PROTEIN_FLOOR_G_PER_KG,
    });
  });

  router.post('/', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'GLP-1 protein guard circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F69CreateGuardSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid GLP-1 protein guard payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.contains_prescription_advice === true) {
      res.status(400).json({
        error: {
          code: 'NON_RX_BOUNDARY_VIOLATION',
          message:
            'Prescription or medication dosing advice is strictly prohibited in GLP-1 protein guard',
        },
      });
      return;
    }
    if (d.non_prescribing_wellness_only !== true) {
      res.status(400).json({
        error: {
          code: 'NON_PRESCRIBING_ACK_REQUIRED',
          message:
            'Explicit acknowledgement of non_prescribing_wellness_only boundary is required',
        },
      });
      return;
    }

    const signingSecret =
      deps.authOptions?.signingSecret ??
      process.env.PROD_AUTH_SIGNING_SECRET ??
      process.env.SESSION_SECRET ??
      '';
    if (signingSecret.length === 0) {
      res.status(500).json({
        error: {
          code: 'SIGNING_SECRET_MISSING',
          message: 'Server signing secret is not configured',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f69-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      proteinGPerKg: d.protein_g_per_kg,
      resistanceSessionsPerWeek: d.resistance_sessions_per_week,
      nonPrescribingWellnessOnly: d.non_prescribing_wellness_only,
      r38LowAppetiteMealsEnabled: d.r38_low_appetite_meals_enabled,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.glp1_protein_guard.v1',
      '/api/v2/prod/glp1-protein-guard',
      tenantId,
      {
        id: item.id,
        protein_g_per_kg: item.protein_g_per_kg,
        resistance_sessions_per_week: item.resistance_sessions_per_week,
        status: item.status,
        sla_met: slaMet,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      sla_met: slaMet,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F69UpdateGuardSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid GLP-1 protein guard update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      proteinGPerKg: parsed.data.protein_g_per_kg,
      resistanceSessionsPerWeek: parsed.data.resistance_sessions_per_week,
      r38LowAppetiteMealsEnabled: parsed.data.r38_low_appetite_meals_enabled,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'GLP-1 protein guard record not found',
          },
        });
        return;
      }
      res.status(409).json({
        error: {
          code: 'VERSION_CONFLICT',
          message: 'Optimistic lock version mismatch',
        },
      });
      return;
    }
    res.status(200).json({ item: updated });
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'GLP-1 protein guard record not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
