import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  TenantResilienceController,
  buildCloudEvent,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F24PdfReportExportRepository,
  PDF_A_RENDER_SLA_P95_MS,
} from '../../export/pdf/f24PdfReportExportRepository.js';
import {
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
  createProdAuthGuard,
} from '../../middleware/prodAuthGuard.js';

export const F24CreateExportJobSchema = z.object({
  template_id: z.string().trim().min(1).max(128),
  pdfa_profile: z
    .enum(['PDF/A-1b', 'PDF/A-2b', 'PDF/A-2u', 'PDF/A-3b'])
    .default('PDF/A-2b'),
  render_p95_ms: z.number().int().min(0).default(0),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F24UpdateExportJobSchema = z.object({
  expected_version: z.number().int().min(1),
  template_id: z.string().trim().min(1).max(128).optional(),
  pdfa_profile: z
    .enum(['PDF/A-1b', 'PDF/A-2b', 'PDF/A-2u', 'PDF/A-3b'])
    .optional(),
  render_p95_ms: z.number().int().min(0).optional(),
  status: z.enum(['queued', 'rendering', 'completed', 'failed']).optional(),
  payload_json: z.record(z.string(), z.unknown()).optional(),
});

export interface F24RouterDeps {
  repository?: F24PdfReportExportRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

function buildSlaMetadata(renderP95Ms: number) {
  return {
    target_p95_ms: PDF_A_RENDER_SLA_P95_MS,
    observed_p95_ms: renderP95Ms,
    compliant: renderP95Ms < PDF_A_RENDER_SLA_P95_MS,
  };
}

export function createF24PdfReportExportRouter(
  deps: F24RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F24PdfReportExportRepository();
  const resilience =
    deps.resilience ??
    new TenantResilienceController({
      maxTokens: 120,
      failureThreshold: 5,
      windowMs: 30_000,
    });
  const authGuard = createProdAuthGuard(deps.authOptions);

  const checkResilience = (tenantId: string, res: Response): boolean => {
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return false;
    }
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'Circuit breaker open for tenant',
        },
        degraded: true,
      });
      return false;
    }
    return true;
  };

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      feature: 'R14-F24',
      status: 'ok',
      degraded: false,
      schema: 'internal.core.v1',
      sla_p95_ms_target: PDF_A_RENDER_SLA_P95_MS,
    });
  });

  router.use(authGuard);

  router.get('/jobs', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const limit = Number(req.query.limit ?? 50);
    try {
      const items = await repo.listByTenant(
        tenantId,
        Number.isFinite(limit) ? limit : 50
      );
      resilience.setTenantDegraded(tenantId, false);
      res.status(200).json({
        items,
        count: items.length,
        sla_target_p95_ms: PDF_A_RENDER_SLA_P95_MS,
      });
    } catch {
      resilience.recordFailure(tenantId);
      res.status(200).json({
        items: [],
        count: 0,
        degraded_fallback_used: true,
        status: 'degraded',
        sla_target_p95_ms: PDF_A_RENDER_SLA_P95_MS,
      });
    }
  });

  router.get('/jobs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'PDF export job not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla: buildSlaMetadata(item.render_p95_ms),
    });
  });

  router.post('/jobs', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const parsed = F24CreateExportJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid PDF export job payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f24-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, manifest } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      templateId: d.template_id,
      pdfaProfile: d.pdfa_profile,
      renderP95Ms: d.render_p95_ms,
      payloadJson: d.payload_json,
    });

    const sla = buildSlaMetadata(item.render_p95_ms);
    const event = buildCloudEvent(
      'com.vitatalent.r14.deterministic_pdf_branded_report_export.v1',
      '/api/v2/pdf-exports',
      tenantId,
      {
        id: item.id,
        template_id: item.template_id,
        pdfa_profile: item.pdfa_profile,
        artifact_sha256: item.artifact_sha256,
        status: item.status,
        sla_compliant: sla.compliant,
      }
    );

    res.status(idempotentReplay ? 200 : 201).json({
      item,
      manifest,
      sla,
      idempotent_replay: idempotentReplay,
      event,
    });
  });

  router.patch('/jobs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const parsed = F24UpdateExportJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid PDF export job update payload',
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
      templateId: parsed.data.template_id,
      pdfaProfile: parsed.data.pdfa_profile,
      renderP95Ms: parsed.data.render_p95_ms,
      status: parsed.data.status,
      payloadJson: parsed.data.payload_json,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'PDF export job not found' },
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

    const sla = buildSlaMetadata(updated.render_p95_ms);
    const event = buildCloudEvent(
      'com.vitatalent.r14.deterministic_pdf_branded_report_export.updated.v1',
      '/api/v2/pdf-exports',
      tenantId,
      {
        id: updated.id,
        status: updated.status,
        version: updated.version,
        sla_compliant: sla.compliant,
      }
    );
    res.status(200).json({ item: updated, sla, event });
  });

  router.delete('/jobs/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'PDF export job not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/jobs/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!checkResilience(tenantId, res)) {
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'PDF export job not found' },
      });
      return;
    }
    const sla = buildSlaMetadata(item.render_p95_ms);
    writeSseEvents(res, [
      {
        event: 'pdf.job',
        data: {
          id: item.id,
          template_id: item.template_id,
          pdfa_profile: item.pdfa_profile,
          artifact_sha256: item.artifact_sha256,
        },
      },
      { event: 'pdf.sla', data: sla },
      { event: 'pdf.done', data: { id: item.id, status: item.status } },
    ]);
  });

  return router;
}

export default createF24PdfReportExportRouter();
