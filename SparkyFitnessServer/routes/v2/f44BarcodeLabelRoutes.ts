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
  F44BarcodeLabelRepository,
  F44_SCAN_SLA_MS,
  isValidGtinBarcode,
} from '../../nutrition/barcode/f44BarcodeLabelRepository.js';

export const F44CreateScanSchema = z.object({
  barcode_gtin: z.string().trim().min(1).max(64),
  source_catalog: z
    .enum(['openfoodfacts', 'usda', 'r34_label_ocr'])
    .default('openfoodfacts'),
  product_name: z.string().trim().min(1).max(256),
  calories_kcal: z.number().min(0).max(10000),
  protein_g: z.number().min(0).max(1000),
  scan_latency_ms: z.number().int().min(0).default(120),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F44UpdateScanSchema = z.object({
  expected_version: z.number().int().min(1),
  barcode_gtin: z.string().trim().min(1).max(64).optional(),
  source_catalog: z.enum(['openfoodfacts', 'usda', 'r34_label_ocr']).optional(),
  product_name: z.string().trim().min(1).max(256).optional(),
  calories_kcal: z.number().min(0).max(10000).optional(),
  protein_g: z.number().min(0).max(1000).optional(),
  scan_latency_ms: z.number().int().min(0).optional(),
  status: z.enum(['logged', 'ocr_fallback', 'sla_breach']).optional(),
});

export interface F44RouterDeps {
  repository?: F44BarcodeLabelRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF44BarcodeLabelRouter(deps: F44RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F44BarcodeLabelRepository();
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
      feature: 'R14-F44',
      status: 'ok',
      degraded: false,
      schema: 'nutrition.barcode_ocr.v1',
      sla_target: '< 400ms scan-to-log',
    });
  });

  router.use(authGuard);

  router.get('/scans', async (req: Request, res: Response) => {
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
          message: 'Barcode & label OCR circuit open',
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

  router.get('/scans/:id', async (req: Request, res: Response) => {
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
          message: 'Barcode scan not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.scan_latency_ms < F44_SCAN_SLA_MS,
    });
  });

  router.post('/scans', async (req: Request, res: Response) => {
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
          message: 'Barcode & label OCR circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F44CreateScanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid barcode scan payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (!isValidGtinBarcode(d.barcode_gtin)) {
      res.status(400).json({
        error: {
          code: 'INVALID_BARCODE',
          message: 'Barcode must be a valid 8 to 14 digit GTIN',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f44-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      barcodeGtin: d.barcode_gtin,
      sourceCatalog: d.source_catalog,
      productName: d.product_name,
      caloriesKcal: d.calories_kcal,
      proteinG: d.protein_g,
      scanLatencyMs: d.scan_latency_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.zero_paywall_instant_barcode_label_ocr.v1',
      '/api/v2/prod/barcode-ocr',
      tenantId,
      {
        id: item.id,
        barcode_gtin: item.barcode_gtin,
        source_catalog: item.source_catalog,
        product_name: item.product_name,
        calories_kcal: item.calories_kcal,
        protein_g: item.protein_g,
        scan_latency_ms: item.scan_latency_ms,
        cache_digest: item.cache_digest,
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

  router.patch('/scans/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F44UpdateScanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid barcode scan update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }
    if (
      parsed.data.barcode_gtin !== undefined &&
      !isValidGtinBarcode(parsed.data.barcode_gtin)
    ) {
      res.status(400).json({
        error: {
          code: 'INVALID_BARCODE',
          message: 'Barcode must be a valid 8 to 14 digit GTIN',
        },
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      barcodeGtin: parsed.data.barcode_gtin,
      sourceCatalog: parsed.data.source_catalog,
      productName: parsed.data.product_name,
      caloriesKcal: parsed.data.calories_kcal,
      proteinG: parsed.data.protein_g,
      scanLatencyMs: parsed.data.scan_latency_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Barcode scan not found',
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
    res.status(200).json({
      item: updated,
      sla_met: updated.scan_latency_ms < F44_SCAN_SLA_MS,
    });
  });

  router.delete('/scans/:id', async (req: Request, res: Response) => {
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
          message: 'Barcode scan not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const items = await repo.listByTenant(tenantId, 20);
    writeSseEvents(res, [
      {
        event: 'barcode.scan.sync',
        data: {
          tenant_id: tenantId,
          count: items.length,
          sla_target_ms: F44_SCAN_SLA_MS,
          scans: items.map((item) => ({
            id: item.id,
            barcode_gtin: item.barcode_gtin,
            source_catalog: item.source_catalog,
            product_name: item.product_name,
            scan_latency_ms: item.scan_latency_ms,
            status: item.status,
          })),
        },
      },
      {
        event: 'barcode.scan.done',
        data: {
          tenant_id: tenantId,
          status: 'ok',
        },
      },
    ]);
  });

  return router;
}

export default createF44BarcodeLabelRouter();
