import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F56CgmBiomarkerRepository,
  F56_LAB_UPLOAD_CONV_SLA_PCT,
  F56_WELLNESS_DISCLAIMER,
} from '../../biomarkers/cgm/f56CgmBiomarkerRepository.js';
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

export const F56CreateOverlaySchema = z.object({
  sensor_source: z.enum(['dexcom', 'libre', 'r34_lab_pdf']),
  avg_glucose_mg_dl: z.number().positive().max(600),
  time_in_range_pct: z.number().min(0).max(100),
  lab_upload_conv_pct: z.number().min(0).max(100).default(48),
  e2ee_cipher_algo: z.string().default(''),
  ciphertext_b64: z.string().default(''),
  iv_b64: z.string().default(''),
  contains_medical_diagnosis: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F56UpdateOverlaySchema = z.object({
  expected_version: z.number().int().min(1),
  time_in_range_pct: z.number().min(0).max(100).optional(),
  lab_upload_conv_pct: z.number().min(0).max(100).optional(),
  status: z.enum(['correlated', 'sla_breach', 'archived']).optional(),
});

export interface F56RouterDeps {
  repository?: F56CgmBiomarkerRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF56CgmBiomarkerRouter(deps: F56RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F56CgmBiomarkerRepository();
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
      feature: 'R14-F56',
      status: 'ok',
      degraded: false,
      schema: 'biomarkers.cgm_overlay.v1',
      wellness_disclaimer: F56_WELLNESS_DISCLAIMER,
      sla_target: `> ${F56_LAB_UPLOAD_CONV_SLA_PCT}% lab upload conversion`,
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
        event: 'cgm_biomarker_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          wellness_disclaimer: F56_WELLNESS_DISCLAIMER,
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
          message: 'CGM biomarker overlay circuit open',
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
          message: 'CGM biomarker overlay not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.lab_upload_conv_pct) > F56_LAB_UPLOAD_CONV_SLA_PCT,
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
          message: 'CGM biomarker overlay circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F56CreateOverlaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CGM biomarker overlay payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.contains_medical_diagnosis) {
      res.status(400).json({
        error: {
          code: 'MEDICAL_ADVICE_BLOCKED',
          message:
            'R38 guardrail blocks medical diagnoses; wellness correlations only',
        },
      });
      return;
    }
    if (
      d.e2ee_cipher_algo !== 'AES-256-GCM' ||
      d.ciphertext_b64.trim().length === 0 ||
      d.iv_b64.trim().length === 0
    ) {
      res.status(400).json({
        error: {
          code: 'E2EE_REQUIRED',
          message:
            'R08 AES-256-GCM ciphertext_b64 and iv_b64 are required for biomarker overlays',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f56-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      sensorSource: d.sensor_source,
      avgGlucoseMgDl: d.avg_glucose_mg_dl,
      timeInRangePct: d.time_in_range_pct,
      labUploadConvPct: d.lab_upload_conv_pct,
      e2eeCipherAlgo: 'AES-256-GCM',
      ciphertextB64: d.ciphertext_b64,
      ivB64: d.iv_b64,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.cgm_blood_biomarker_wellness_overlay.v1',
      '/api/v2/prod/cgm-biomarker-overlay',
      tenantId,
      {
        id: item.id,
        sensor_source: item.sensor_source,
        wellness_disclaimer: item.wellness_disclaimer,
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
    const parsed = F56UpdateOverlaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid CGM biomarker overlay update payload',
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
      timeInRangePct: parsed.data.time_in_range_pct,
      labUploadConvPct: parsed.data.lab_upload_conv_pct,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'CGM biomarker overlay not found',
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
          message: 'CGM biomarker overlay not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
