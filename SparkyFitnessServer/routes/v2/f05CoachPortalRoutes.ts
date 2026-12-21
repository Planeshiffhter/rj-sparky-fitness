import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  createProdAuthGuard,
  resolveValidatedSigningSecret,
  type AuthDbExecutor,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import {
  buildCloudEvent,
  computeHmacSha256Hex,
  computeSha256Hex,
  encryptAes256Gcm,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  F05CoachPortalRepository,
  type F05CoachPortalRecord,
} from '../../core/coach-client/f05CoachPortalRepository.js';

export interface F05CoachPortalRouterDeps {
  repository?: F05CoachPortalRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

const createPortalSchema = z.object({
  portal_name: z.string().trim().min(2).max(120),
  client_email: z.email(),
  coach_notes: z.string().trim().min(1).max(4000),
  scopes: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
});

const updatePortalSchema = z
  .object({
    portal_name: z.string().trim().min(2).max(120).optional(),
    coach_notes: z.string().trim().min(1).max(4000).optional(),
    scopes: z.array(z.string().trim().min(1).max(64)).min(1).max(20).optional(),
    status: z.enum(['active', 'paused', 'revoked']).optional(),
    expected_version: z.number().int().positive(),
  })
  .refine(
    (data) =>
      data.portal_name !== undefined ||
      data.coach_notes !== undefined ||
      data.scopes !== undefined ||
      data.status !== undefined,
    { message: 'At least one mutable field must be provided.' }
  );

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error:
      details !== undefined ? { code, message, details } : { code, message },
  });
}

function extractParamId(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) {
    return (raw[0] ?? '').trim();
  }
  return (raw ?? '').trim();
}

function buildGrantSignature(
  tenantId: string,
  clientEmailHash: string,
  scopes: string[],
  secret: string
): string {
  const canonicalScopes = [...scopes].sort().join(',');
  return computeHmacSha256Hex(
    `${tenantId}:${clientEmailHash}:${canonicalScopes}`,
    secret
  );
}

function toPortalResponse(record: F05CoachPortalRecord) {
  return {
    id: record.id,
    tenant_id: record.tenantId,
    coach_actor_id: record.coachActorId,
    portal_name: record.portalName,
    client_email_hash: record.clientEmailHash,
    coach_notes_encrypted: {
      algorithm: 'aes-256-gcm' as const,
      ciphertext: record.coachNotesCiphertext,
      iv: record.coachNotesIv,
      auth_tag: record.coachNotesAuthTag,
    },
    scopes: record.scopes,
    status: record.status,
    version: record.version,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function createF05CoachPortalRouter(
  deps: F05CoachPortalRouterDeps = {}
): Router {
  const router = Router();
  const repository = deps.repository ?? new F05CoachPortalRepository();
  const resilience = deps.resilience ?? new TenantResilienceController();

  const writeGuard = createProdAuthGuard({
    requiredRoles: ['coach', 'admin', 'owner'],
    requireWriteAccess: true,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const readGuard = createProdAuthGuard({
    requiredRoles: ['member'],
    requireWriteAccess: false,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const handleCreatePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId, actorId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Coach-client portal service is temporarily degraded for this tenant.'
      );
      return;
    }

    const parsed = createPortalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid coach-client portal payload.',
        parsed.error.issues
      );
      return;
    }

    const idempotencyKey = req.header('idempotency-key')?.trim() || null;

    try {
      if (idempotencyKey) {
        const existing = await repository.findByIdempotencyKey(
          tenantId,
          idempotencyKey
        );
        if (existing) {
          const replayEvent = buildCloudEvent(
            'com.sparkyfitness.r14.f05.portal.created',
            '/api/v2/r14/f05/portals',
            existing.id,
            {
              portal_id: existing.id,
              tenant_id: existing.tenantId,
              client_email_hash: existing.clientEmailHash,
              scopes: existing.scopes,
              version: existing.version,
              idempotent_replay: true,
            }
          );
          res.status(200).json({
            portal: toPortalResponse(existing),
            grant_signature: existing.grantSignature,
            event: replayEvent,
            idempotent_replay: true,
          });
          return;
        }
      }

      const secret = resolveValidatedSigningSecret(deps.signingSecret);
      const normalizedEmail = parsed.data.client_email.trim().toLowerCase();
      const clientEmailHash = computeSha256Hex(normalizedEmail);
      const encryptedNotes = encryptAes256Gcm(parsed.data.coach_notes, secret);
      const uniqueScopes = Array.from(new Set(parsed.data.scopes));
      const grantSignature = buildGrantSignature(
        tenantId,
        clientEmailHash,
        uniqueScopes,
        secret
      );

      const created = await repository.createPortal({
        tenantId,
        coachActorId: actorId,
        portalName: parsed.data.portal_name,
        clientEmailHash,
        coachNotesCiphertext: encryptedNotes.ciphertext,
        coachNotesIv: encryptedNotes.iv,
        coachNotesAuthTag: encryptedNotes.authTag,
        grantSignature,
        scopes: uniqueScopes,
        idempotencyKey,
      });

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.created',
        '/api/v2/r14/f05/portals',
        created.id,
        {
          portal_id: created.id,
          tenant_id: created.tenantId,
          client_email_hash: created.clientEmailHash,
          scopes: created.scopes,
          version: created.version,
        }
      );

      res.status(201).json({
        portal: toPortalResponse(created),
        grant_signature: created.grantSignature,
        event,
        idempotent_replay: false,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to create coach-client portal.'
      );
    }
  };

  const handleListPortals: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    try {
      const portals = await repository.listPortals(tenantId);
      res.status(200).json({
        portals: portals.map(toPortalResponse),
        count: portals.length,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to list coach-client portals.'
      );
    }
  };

  const handleGetPortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    try {
      const portal = await repository.getPortalById(tenantId, portalId);
      if (!portal) {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }
      res.status(200).json({ portal: toPortalResponse(portal) });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to load coach-client portal.'
      );
    }
  };

  const handleUpdatePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    const parsed = updatePortalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid coach-client portal update payload.',
        parsed.error.issues
      );
      return;
    }

    try {
      let coachNotesCiphertext: string | undefined;
      let coachNotesIv: string | undefined;
      let coachNotesAuthTag: string | undefined;
      let uniqueScopes: string[] | undefined;
      let grantSignature: string | undefined;

      if (
        parsed.data.coach_notes !== undefined ||
        parsed.data.scopes !== undefined
      ) {
        const secret = resolveValidatedSigningSecret(deps.signingSecret);
        if (parsed.data.coach_notes !== undefined) {
          const encrypted = encryptAes256Gcm(parsed.data.coach_notes, secret);
          coachNotesCiphertext = encrypted.ciphertext;
          coachNotesIv = encrypted.iv;
          coachNotesAuthTag = encrypted.authTag;
        }
        if (parsed.data.scopes !== undefined) {
          uniqueScopes = Array.from(new Set(parsed.data.scopes));
          const current = await repository.getPortalById(tenantId, portalId);
          if (!current) {
            sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
            return;
          }
          grantSignature = buildGrantSignature(
            tenantId,
            current.clientEmailHash,
            uniqueScopes,
            secret
          );
        }
      }

      const result = await repository.updatePortal({
        tenantId,
        portalId,
        expectedVersion: parsed.data.expected_version,
        portalName: parsed.data.portal_name,
        coachNotesCiphertext,
        coachNotesIv,
        coachNotesAuthTag,
        grantSignature,
        scopes: uniqueScopes,
        status: parsed.data.status,
      });

      if (result === 'CONFLICT') {
        sendError(
          res,
          409,
          'VERSION_CONFLICT',
          'Portal version conflict; refresh and retry with latest expected_version.'
        );
        return;
      }

      if (result === 'NOT_FOUND') {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.updated',
        '/api/v2/r14/f05/portals',
        result.id,
        {
          portal_id: result.id,
          tenant_id: result.tenantId,
          scopes: result.scopes,
          status: result.status,
          version: result.version,
        }
      );

      res.status(200).json({
        portal: toPortalResponse(result),
        grant_signature: result.grantSignature,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to update coach-client portal.'
      );
    }
  };

  const handleDeletePortal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal requests.'
      );
      return;
    }

    const portalId = extractParamId(req.params.id);
    if (!portalId) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Portal id is required.');
      return;
    }

    try {
      const deleted = await repository.deletePortalCascade(tenantId, portalId);
      if (!deleted) {
        sendError(res, 404, 'NOT_FOUND', 'Coach-client portal not found.');
        return;
      }

      const event = buildCloudEvent(
        'com.sparkyfitness.r14.f05.portal.deleted',
        '/api/v2/r14/f05/portals',
        portalId,
        {
          portal_id: portalId,
          tenant_id: tenantId,
          cascaded_policies: true,
        }
      );

      res.status(200).json({
        deleted: true,
        portal_id: portalId,
        event,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to delete coach-client portal.'
      );
    }
  };

  const handleStream: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendError(
        res,
        429,
        'RATE_LIMITED',
        'Rate limit exceeded for coach-client portal stream.'
      );
      return;
    }

    try {
      const portals = await repository.listPortals(tenantId);
      writeSseEvents(res, [
        {
          event: 'portal.snapshot',
          data: {
            tenant_id: tenantId,
            count: portals.length,
            portals: portals.map(toPortalResponse),
          },
        },
        {
          event: 'portal.heartbeat',
          data: {
            tenant_id: tenantId,
            degraded: resilience.isTenantDegraded(tenantId),
            circuit_open: resilience.isCircuitOpen(tenantId),
            timestamp: new Date().toISOString(),
          },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      sendError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to stream coach-client portals.'
      );
    }
  };

  const handleHealthz: RequestHandler = (
    req: AuthenticatedProdRequest,
    res: Response
  ): void => {
    const principal = req.prodPrincipal;
    if (!principal) {
      sendError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;
    const degraded = resilience.isTenantDegraded(tenantId);
    const circuitOpen = resilience.isCircuitOpen(tenantId);
    res.status(200).json({
      status: degraded || circuitOpen ? 'degraded' : 'ok',
      feature: 'r14-f05-coach-client-portals',
      tenant_id: tenantId,
      degraded,
      circuit_open: circuitOpen,
      timestamp: new Date().toISOString(),
    });
  };

  router.get('/healthz', readGuard, handleHealthz);
  router.get('/stream', readGuard, handleStream);

  router.post('/portals', writeGuard, handleCreatePortal);
  router.post('/', writeGuard, handleCreatePortal);

  router.get('/portals', readGuard, handleListPortals);
  router.get('/', readGuard, handleListPortals);

  router.get('/portals/:id', readGuard, handleGetPortal);
  router.patch('/portals/:id', writeGuard, handleUpdatePortal);
  router.delete('/portals/:id', writeGuard, handleDeletePortal);

  router.get('/:id', readGuard, handleGetPortal);
  router.patch('/:id', writeGuard, handleUpdatePortal);
  router.delete('/:id', writeGuard, handleDeletePortal);

  return router;
}

export default createF05CoachPortalRouter();
