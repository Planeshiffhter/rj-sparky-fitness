import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  CPU_FAST_PATH_MS_PER_PAGE_SLA,
  F30NeuralOcrRepository,
  isCpuFastPathSlaMet,
} from '../../ingest/ocr/f30NeuralOcrRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F30CreateOcrJobSchema = z.object({
  source_ref: z.string().trim().min(1).max(255),
  confidence_score: z.number().int().min(0).max(100),
  page_count: z.number().int().min(1).max(10_000).default(1),
  ms_per_page: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F30UpdateOcrJobSchema = z.object({
  expected_version: z.number().int().min(1),
  confidence_score: z.number().int().min(0).max(100).optional(),
  ms_per_page: z.number().int().min(0).optional(),
  status: z.enum(['queued', 'completed', 'escalated', 'failed']).optional(),
});

export interface F30RouterDeps {
  repository?: F30NeuralOcrRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF30NeuralOcrRouter(deps: F30RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F30NeuralOcrRepository();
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
      feature: 'R14-F30',
      status: 'ok',
      degraded: false,
      schema: 'ingest.ocr.v1',
      sla_target: `< ${CPU_FAST_PATH_MS_PER_PAGE_SLA}ms/page CPU fast-path`,
      engine_routing: {
        tesseract: '>= 90',
        surya: '>= 75',
        paddle: '>= 60',
        'minicpm-v': '< 60 (escalated)',
      },
    });
  });

  router.use(authGuard);

  router.get('/jobs', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Neural OCR circuit open' },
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

  router.get('/jobs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'OCR extraction job not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isCpuFastPathSlaMet(item.ms_per_page),
    });
  });

  router.post('/jobs', async (req: Request, res: Response) => {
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
        error: { code: 'CIRCUIT_OPEN', message: 'Neural OCR circuit open' },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F30CreateOcrJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid OCR extraction job payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f30-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      sourceRef: d.source_ref,
      confidenceScore: d.confidence_score,
      pageCount: d.page_count,
      msPerPage: d.ms_per_page,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.neural_ocr_attachment_ingestion.v1',
      '/api/v2/prod/neural-ocr',
      tenantId,
      {
        id: item.id,
        ocr_engine: item.ocr_engine,
        source_sha256: item.source_sha256,
        confidence_score: item.confidence_score,
        page_count: item.page_count,
        ms_per_page: item.ms_per_page,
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

  router.patch('/jobs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F30UpdateOcrJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid OCR extraction job update payload',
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
      confidenceScore: parsed.data.confidence_score,
      msPerPage: parsed.data.ms_per_page,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'OCR extraction job not found' },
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
      sla_met: isCpuFastPathSlaMet(updated.ms_per_page),
    });
  });

  router.delete('/jobs/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'OCR extraction job not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/jobs/:id/stream', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'OCR extraction job not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'ocr.job',
        data: {
          id: item.id,
          ocr_engine: item.ocr_engine,
          source_sha256: item.source_sha256,
          confidence_score: item.confidence_score,
          page_count: item.page_count,
        },
      },
      {
        event: 'ocr.done',
        data: {
          id: item.id,
          status: item.status,
          ms_per_page: item.ms_per_page,
          sla_met: isCpuFastPathSlaMet(item.ms_per_page),
        },
      },
    ]);
  });

  return router;
}

export default createF30NeuralOcrRouter();
