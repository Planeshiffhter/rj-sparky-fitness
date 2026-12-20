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
  F29VoiceMultimodalRepository,
  isTtfaSlaMet,
} from '../../voice/multimodal/f29VoiceMultimodalRepository.js';

export const F29CreateSessionSchema = z.object({
  locale_code: z.string().trim().min(2).max(32).default('en-US'),
  codec: z.enum(['opus', 'pcm16']).default('opus'),
  vad_confidence: z.number().int().min(0).max(100).default(95),
  ttfa_ms: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const F29UpdateSessionSchema = z.object({
  expected_version: z.number().int().min(1),
  locale_code: z.string().trim().min(2).max(32).optional(),
  codec: z.enum(['opus', 'pcm16']).optional(),
  vad_confidence: z.number().int().min(0).max(100).optional(),
  ttfa_ms: z.number().int().min(0).optional(),
  status: z.enum(['streaming', 'completed', 'sla_breach']).optional(),
});

export interface F29RouterDeps {
  repository?: F29VoiceMultimodalRepository;
  resilience?: TenantResilienceController;
  authOptions?: ProdAuthGuardOptions;
}

export function createF29VoiceMultimodalRouter(
  deps: F29RouterDeps = {}
): Router {
  const router = express.Router();
  const repo = deps.repository ?? new F29VoiceMultimodalRepository();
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
      feature: 'R14-F29',
      status: 'ok',
      degraded: false,
      schema: 'voice.multimodal.v1',
      sla_target: 'TTFA < 220ms streaming SLA',
    });
  });

  router.use(authGuard);

  router.get('/sessions', async (req: Request, res: Response) => {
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
          message: 'Voice multimodal circuit open',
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

  router.get('/sessions/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Audio media session not found' },
      });
      return;
    }
    res.status(200).json({
      item,
      sla_met: isTtfaSlaMet(item.ttfa_ms),
    });
  });

  router.post('/sessions', async (req: Request, res: Response) => {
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
          message: 'Voice multimodal circuit open',
        },
        degraded_fallback_used: true,
      });
      return;
    }
    const parsed = F29CreateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid audio media session payload',
          issues: parsed.error.issues,
        },
      });
      return;
    }

    const idempotencyKey =
      (req.header('Idempotency-Key') ?? '').trim() || `f29-${randomUUID()}`;
    const d = parsed.data;
    const { item, idempotentReplay, slaMet } = await repo.createOrReplay({
      tenantId,
      idempotencyKey,
      localeCode: d.locale_code,
      codec: d.codec,
      vadConfidence: d.vad_confidence,
      ttfaMs: d.ttfa_ms,
      payloadJson: d.metadata,
    });

    const event = buildCloudEvent(
      'com.vitatalent.r14.multilingual_tts_voice_command_mode.v1',
      '/api/v2/prod/voice-multimodal',
      tenantId,
      {
        id: item.id,
        locale_code: item.locale_code,
        codec: item.codec,
        vad_confidence: item.vad_confidence,
        ttfa_ms: item.ttfa_ms,
        audio_manifest_sha256: item.audio_manifest_sha256,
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

  router.patch('/sessions/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    if (!resilience.consumeRateToken(tenantId)) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' },
      });
      return;
    }
    const parsed = F29UpdateSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid audio media session update payload',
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
      localeCode: parsed.data.locale_code,
      codec: parsed.data.codec,
      vadConfidence: parsed.data.vad_confidence,
      ttfaMs: parsed.data.ttfa_ms,
      status: parsed.data.status,
    });
    if (!updated) {
      const exists = await repo.getById(tenantId, id);
      if (!exists) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Audio media session not found',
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
      sla_met: isTtfaSlaMet(updated.ttfa_ms),
    });
  });

  router.delete('/sessions/:id', async (req: Request, res: Response) => {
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
        error: { code: 'NOT_FOUND', message: 'Audio media session not found' },
      });
      return;
    }
    res.status(200).json({ deleted: true, id });
  });

  router.get('/sessions/:id/stream', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;
    const id = String(req.params.id ?? '').trim();
    const item = await repo.getById(tenantId, id);
    if (!item) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Audio media session not found' },
      });
      return;
    }
    writeSseEvents(res, [
      {
        event: 'voice.session',
        data: {
          id: item.id,
          locale_code: item.locale_code,
          codec: item.codec,
          vad_confidence: item.vad_confidence,
          audio_manifest_sha256: item.audio_manifest_sha256,
        },
      },
      {
        event: 'voice.done',
        data: {
          id: item.id,
          status: item.status,
          ttfa_ms: item.ttfa_ms,
          sla_met: isTtfaSlaMet(item.ttfa_ms),
        },
      },
    ]);
  });

  return router;
}

export default createF29VoiceMultimodalRouter();
