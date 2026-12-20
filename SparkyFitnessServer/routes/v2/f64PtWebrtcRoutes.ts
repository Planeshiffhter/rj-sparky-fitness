import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  F64PtWebrtcRepository,
  F64_COACH_ADOPTION_SLA_PCT,
} from '../../coaching/webrtc/f64PtWebrtcRepository.js';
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

export const F64CreateSessionSchema = z.object({
  room_code: z.string().min(3).max(128),
  media_mode: z.enum(['video_hd', 'audio_first_fallback']).default('video_hd'),
  bandwidth_kbps: z.number().nonnegative().max(100_000),
  coach_adoption_pct: z.number().min(0).max(100).default(45),
  e2ee_consent_granted: z.boolean().default(false),
  r38_notes_enabled: z.boolean().default(false),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F64UpdateSessionSchema = z.object({
  expected_version: z.number().int().min(1),
  media_mode: z.enum(['video_hd', 'audio_first_fallback']).optional(),
  bandwidth_kbps: z.number().nonnegative().max(100_000).optional(),
  coach_adoption_pct: z.number().min(0).max(100).optional(),
  r38_notes_enabled: z.boolean().optional(),
  status: z
    .enum(['active', 'audio_fallback', 'sla_breach', 'ended'])
    .optional(),
});

export interface F64RouterDeps {
  repository?: F64PtWebrtcRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF64PtWebrtcRouter(deps: F64RouterDeps = {}): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F64PtWebrtcRepository();
  const resilience =
    deps.resilience ??
    new TenantResilienceController({
      maxTokens: 120,
      failureThreshold: 5,
      windowMs: 30_000,
    });
  const authGuard = createProdAuthGuard(deps.authOptions);
  const signingSecret =
    deps.authOptions?.signingSecret ??
    process.env.PROD_AUTH_SIGNING_SECRET ??
    process.env.SESSION_SECRET ??
    '';

  router.use((_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      feature: 'R14-F64',
      status: 'ok',
      degraded: false,
      schema: 'coaching.pt_webrtc_sessions.v1',
      sla_target: `>= ${F64_COACH_ADOPTION_SLA_PCT}% coach adoption`,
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
        event: 'pt_webrtc_snapshot',
        data: {
          tenant_id: tenantId,
          count: items.length,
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
          message: 'PT WebRTC check-in circuit open',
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
          message: 'PT WebRTC session not found',
        },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: Number(item.coach_adoption_pct) >= F64_COACH_ADOPTION_SLA_PCT,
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
          message: 'PT WebRTC check-in circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F64CreateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid PT WebRTC session payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const d = parsed.data;
    if (d.e2ee_consent_granted !== true) {
      res.status(400).json({
        error: {
          code: 'E2EE_CONSENT_REQUIRED',
          message:
            'Explicit end-to-end encryption consent is required before starting a live PT WebRTC session',
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f64-${randomUUID()}`;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      roomCode: d.room_code,
      mediaMode: d.media_mode,
      bandwidthKbps: d.bandwidth_kbps,
      coachAdoptionPct: d.coach_adoption_pct,
      e2eeConsentGranted: d.e2ee_consent_granted,
      r38NotesEnabled: d.r38_notes_enabled,
      signingSecret,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.pt_webrtc_checkins.v1',
      '/api/v2/prod/pt-webrtc-checkins',
      tenantId,
      {
        id: item.id,
        room_code: item.room_code,
        media_mode: item.media_mode,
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
    const parsed = F64UpdateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid PT WebRTC session update payload',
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
      mediaMode: parsed.data.media_mode,
      bandwidthKbps: parsed.data.bandwidth_kbps,
      coachAdoptionPct: parsed.data.coach_adoption_pct,
      r38NotesEnabled: parsed.data.r38_notes_enabled,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'PT WebRTC session not found',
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
          message: 'PT WebRTC session not found',
        },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  return router;
}
