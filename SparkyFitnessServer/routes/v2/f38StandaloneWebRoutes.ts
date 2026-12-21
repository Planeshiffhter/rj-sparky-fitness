import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F38StandaloneWebRepository,
  F38_ONBOARDING_SLA_SEC,
  validateShellRoutes,
} from '../../apps/web/f38StandaloneWebRepository.js';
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

export const F38CreateProfileSchema = z.object({
  workspace_slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/i),
  sso_mode: z.enum(['oidc', 'saml', 'passkey', 'local']).default('oidc'),
  onboarding_sec: z.number().int().min(0).default(45),
  enabled_routes: z
    .array(z.string().trim().min(1))
    .min(1)
    .default(['/dashboard', '/nutrition', '/workouts', '/coach', '/privacy']),
  wcag_aa_verified: z.boolean().default(true),
  payload_json: z.record(z.string(), z.unknown()).default({}),
});

export const F38UpdateProfileSchema = z.object({
  expected_version: z.number().int().min(1),
  workspace_slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/i)
    .optional(),
  sso_mode: z.enum(['oidc', 'saml', 'passkey', 'local']).optional(),
  onboarding_sec: z.number().int().min(0).optional(),
  enabled_routes: z.array(z.string().trim().min(1)).min(1).optional(),
  wcag_aa_verified: z.boolean().optional(),
  status: z.enum(['ready', 'sla_breach', 'draft']).optional(),
});

export interface F38RouterDeps {
  repository?: F38StandaloneWebRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF38StandaloneWebRouter(deps: F38RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F38StandaloneWebRepository();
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
      feature: 'R14-F38',
      status: 'ok',
      degraded: false,
      schema: 'apps.web.standalone.v1',
      sla_target: '< 120s guided onboarding',
    });
  });

  router.use(authGuard);

  router.get('/profiles', async (req: Request, res: Response) => {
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
          message: 'Standalone web circuit open',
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

  router.get('/profiles/:id', async (req: Request, res: Response) => {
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
          message: 'Standalone web profile not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: item.onboarding_sec < F38_ONBOARDING_SLA_SEC,
    });
  });

  router.post('/profiles', async (req: Request, res: Response) => {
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
          message: 'Standalone web circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F38CreateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid standalone web profile payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const invalidRoutes = validateShellRoutes(parsed.data.enabled_routes);
    if (invalidRoutes.length > 0) {
      res.status(400).json({
        error: {
          code: 'INVALID_SHELL_ROUTE',
          message: 'One or more shell routes are not allowed',
          invalid_routes: invalidRoutes,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f38-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      workspaceSlug: d.workspace_slug,
      ssoMode: d.sso_mode,
      onboardingSec: d.onboarding_sec,
      enabledRoutes: d.enabled_routes,
      wcagAaVerified: d.wcag_aa_verified,
      payloadJson: d.payload_json,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.standalone_web_application.v1',
      '/api/v2/prod/standalone-web',
      tenantId,
      {
        id: item.id,
        workspace_slug: item.workspace_slug,
        sso_mode: item.sso_mode,
        shell_digest: item.shell_digest,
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

  router.patch('/profiles/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F38UpdateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid standalone web profile update payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    if (parsed.data.enabled_routes) {
      const invalidRoutes = validateShellRoutes(parsed.data.enabled_routes);
      if (invalidRoutes.length > 0) {
        res.status(400).json({
          error: {
            code: 'INVALID_SHELL_ROUTE',
            message: 'One or more shell routes are not allowed',
            invalid_routes: invalidRoutes,
          },
        });
        return;
      }
    }

    const id = String(req.params.id ?? '').trim();
    const updated = await repo.updateWithOptimisticLock({
      tenantId,
      id,
      expectedVersion: parsed.data.expected_version,
      workspaceSlug: parsed.data.workspace_slug,
      ssoMode: parsed.data.sso_mode,
      onboardingSec: parsed.data.onboarding_sec,
      enabledRoutes: parsed.data.enabled_routes,
      wcagAaVerified: parsed.data.wcag_aa_verified,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Standalone web profile not found',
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
      sla_met: updated.onboarding_sec < F38_ONBOARDING_SLA_SEC,
    });
  });

  router.delete('/profiles/:id', async (req: Request, res: Response) => {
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
          message: 'Standalone web profile not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const items = await repo.listByTenant(tenantId, 20);
    writeSseEvents(res, [
      {
        event: 'standalone_web.snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
          profile_ids: items.map((item) => item.id),
        },
      },
      {
        event: 'standalone_web.done',
        data: {
          tenant_id: tenantId,
          status: 'complete',
        },
      },
    ]);
  });

  return router;
}

export default createF38StandaloneWebRouter();
