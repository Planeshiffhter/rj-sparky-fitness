import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F54ConsentRequiredError,
  F54FhirR4ExportRepository,
  F54ReadOnlyScopeRequiredError,
  F54_EXPORT_MODE_READ_ONLY,
  F54_FHIR_R4_VALID_SLA_REQUIRED,
} from '../../clinical/fhir/f54FhirR4ExportRepository.js';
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

export const F54CreateExportSchema = z.object({
  target_clinic_label: z.string().trim().min(1).max(255),
  export_mode: z.string().trim().min(1).max(64).default('read_only_export'),
  explicit_user_consent: z.boolean(),
  resource_count: z.number().int().min(1).max(500).default(1),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F54UpdateExportSchema = z.object({
  expected_version: z.number().int().min(1),
  target_clinic_label: z.string().trim().min(1).max(255).optional(),
  status: z.enum(['exported', 'revoked', 'sla_breach']).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface F54RouterDeps {
  repository?: F54FhirR4ExportRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF54FhirR4ExportRouter(deps: F54RouterDeps = {}): Router {
  const router = express.Router();
  const repo =
    deps.repository ??
    new F54FhirR4ExportRepository(undefined, deps.authOptions?.signingSecret);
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
      feature: 'R14-F54',
      status: 'ok',
      degraded: false,
      schema: 'clinical.fhir_r4.v1',
      sla_target: '100% HL7 FHIR R4 valid read-only bundle export',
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'FHIR R4 export bridge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    try {
      const items = await repo.listByTenant(tenantId, 50);
      resilience.setTenantDegraded(tenantId, false);
      writeSseEvents(res, [
        {
          event: 'fhir_r4_export.snapshot',
          data: {
            tenant_id: tenantId,
            count: items.length,
            export_ids: items.map((item) => item.id),
          },
        },
        {
          event: 'fhir_r4_export.done',
          data: { tenant_id: tenantId, status: 'ok' },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      writeSseEvents(res, [
        {
          event: 'fhir_r4_export.degraded',
          data: {
            tenant_id: tenantId,
            count: 0,
            degraded_fallback_used: true,
          },
        },
        {
          event: 'fhir_r4_export.done',
          data: { tenant_id: tenantId, status: 'degraded' },
        },
      ]);
    }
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
          message: 'FHIR R4 export bridge circuit open',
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'FHIR R4 export bridge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'FHIR R4 export record not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.fhir_r4_valid === F54_FHIR_R4_VALID_SLA_REQUIRED,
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
          message: 'FHIR R4 export bridge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F54CreateExportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid FHIR R4 export payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.explicit_user_consent !== true) {
      res.status(400).json({
        error: {
          code: 'CONSENT_REQUIRED',
          message:
            'Explicit user consent is required before exporting HL7 FHIR R4 data',
        },
      });
      return;
    }
    if (d.export_mode !== F54_EXPORT_MODE_READ_ONLY) {
      res.status(400).json({
        error: {
          code: 'READ_ONLY_SCOPE_REQUIRED',
          message:
            'Only read_only_export mode is permitted; EHR writeback is forbidden',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f54-${randomUUID()}`;

    try {
      const { item, bundle, idempotentReplay, slaMet } =
        await repo.createOrReplay({
          tenantId,
          idempotencyKey,
          targetClinicLabel: d.target_clinic_label,
          exportMode: d.export_mode,
          explicitUserConsent: d.explicit_user_consent,
          resourceCount: d.resource_count,
          payloadJson: d.metadata,
          signingSecret: deps.authOptions?.signingSecret,
        });

      const event = buildCloudEvent(
        'com.vitatalent.r14.fhir_r4_export_bridge.v1',
        '/api/v2/prod/fhir-r4-export',
        tenantId,
        {
          id: item.id,
          target_clinic_label: item.target_clinic_label,
          export_mode: item.export_mode,
          resource_count: item.resource_count,
          fhir_r4_valid: item.fhir_r4_valid,
          status: item.status,
          sla_met: slaMet,
        }
      );

      res.status(idempotentReplay ? 200 : 201).json({
        item,
        bundle,
        sla_met: slaMet,
        idempotent_replay: idempotentReplay,
        event,
      });
    } catch (err) {
      if (
        err instanceof F54ConsentRequiredError ||
        err instanceof F54ReadOnlyScopeRequiredError
      ) {
        res.status(400).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      throw err;
    }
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'FHIR R4 export bridge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const parsed = F54UpdateExportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid FHIR R4 export update payload',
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
      targetClinicLabel: parsed.data.target_clinic_label,
      status: parsed.data.status,
      payloadJson: parsed.data.metadata,
    });

    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'FHIR R4 export record not found',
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

    const slaMet = updated.fhir_r4_valid === F54_FHIR_R4_VALID_SLA_REQUIRED;
    const event = buildCloudEvent(
      'com.vitatalent.r14.fhir_r4_export_bridge.updated.v1',
      '/api/v2/prod/fhir-r4-export',
      tenantId,
      {
        id: updated.id,
        target_clinic_label: updated.target_clinic_label,
        version: updated.version,
        status: updated.status,
        sla_met: slaMet,
      }
    );

    res.status(200).json({ item: updated, sla_met: slaMet, event });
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
    if (resilience.isCircuitOpen(tenantId)) {
      res.status(503).json({
        error: {
          code: 'CIRCUIT_OPEN',
          message: 'FHIR R4 export bridge circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }

    const id = String(req.params.id ?? '').trim();
    const deleted = await repo.softDelete(tenantId, id);
    if (!deleted) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'FHIR R4 export record not found',
        },
      });
      return;
    }

    const event = buildCloudEvent(
      'com.vitatalent.r14.fhir_r4_export_bridge.deleted.v1',
      '/api/v2/prod/fhir-r4-export',
      tenantId,
      {
        id,
        status: 'deleted',
      }
    );

    res.status(200).json({ deleted: true, id, event });
  });

  return router;
}

export default createF54FhirR4ExportRouter();
