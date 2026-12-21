import { randomUUID } from 'node:crypto';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  decryptAes256Gcm,
  encryptAes256Gcm,
  TenantResilienceController,
  writeSseEvents,
  type DbClientFactory,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  resolveValidatedSigningSecret,
  type AuthenticatedProdRequest,
  type ProdAuthGuardOptions,
} from '../../middleware/prodAuthGuard.js';
import {
  AUDIT_LEDGER_TABLE,
  computeAuditEntryHash,
  F18E2eeAuditLedgerRepository,
  type AuditLedgerStatus,
} from '../../security/e2ee/f18E2eeAuditLedgerRepository.js';

export const F18_CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.r08_zero_knowledge_e2ee_sensitive_vault_mode.v1';

export const F18_CLOUD_EVENT_SOURCE =
  '/api/v2/rj_sparky_fitness/r08-zero-knowledge-e2ee-sensitive-vault-mode';

export interface F18E2eeAuditLedgerRouterDeps {
  repository?: F18E2eeAuditLedgerRepository;
  dbClientFactory?: DbClientFactory;
  authOptions?: ProdAuthGuardOptions;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

const createEntrySchema = z.object({
  vaultScope: z.string().trim().min(1).max(128),
  action: z.string().trim().min(1).max(128),
  keyVersion: z.string().trim().min(1).max(64).default('v1'),
  sensitivePayload: z.union([
    z.string().min(1),
    z
      .record(z.string(), z.unknown())
      .refine(
        (obj) => Object.keys(obj).length > 0,
        'sensitivePayload object must not be empty'
      ),
  ]),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const patchEntrySchema = z
  .object({
    expectedVersion: z.number().int().min(1).optional(),
    expected_version: z.number().int().min(1).optional(),
    status: z
      .enum(['sealed', 'verified', 'quarantined', 'archived'])
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (data) =>
      data.expectedVersion !== undefined || data.expected_version !== undefined,
    'expectedVersion (or expected_version) is required'
  )
  .refine(
    (data) => data.status !== undefined || data.metadata !== undefined,
    'At least one of status or metadata must be provided'
  );

function sendNoStoreError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: { code, message },
    ...(extra ?? {}),
  });
}

function parseLimitParam(raw: unknown): number {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return 50;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 50;
  }
  return Math.min(parsed, 200);
}

function serializeSensitivePayload(
  payload: string | Record<string, unknown>
): string {
  return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

function tryParseDecryptedPayload(plaintext: string): unknown {
  try {
    return JSON.parse(plaintext) as unknown;
  } catch {
    return plaintext;
  }
}

function tryDecryptEnvelope(
  bundle: { ciphertext: string; iv: string; authTag: string },
  secret: string
): { decryptionValid: boolean; decryptedPayload: unknown } {
  try {
    const decryptedText = decryptAes256Gcm(bundle, secret);
    return {
      decryptionValid: true,
      decryptedPayload: tryParseDecryptedPayload(decryptedText),
    };
  } catch {
    return {
      decryptionValid: false,
      decryptedPayload: null,
    };
  }
}

export function createF18E2eeAuditLedgerRouter(
  deps?: F18E2eeAuditLedgerRouterDeps
): Router {
  const router = Router();
  const repository =
    deps?.repository ?? new F18E2eeAuditLedgerRepository(deps?.dbClientFactory);
  const resilience = deps?.resilience ?? new TenantResilienceController();

  const resolveSecret = (): string =>
    resolveValidatedSigningSecret(
      deps?.signingSecret ?? deps?.authOptions?.signingSecret
    );

  const readGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['viewer'],
    requireWriteAccess: false,
  });

  const writeGuard = createProdAuthGuard({
    ...deps?.authOptions,
    requiredRoles: deps?.authOptions?.requiredRoles ?? ['member'],
    requireWriteAccess: true,
  });

  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const enforceTenantResilience = (
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const authReq = req as AuthenticatedProdRequest;
    const tenantId = authReq.prodPrincipal!.tenantId;

    if (resilience.isCircuitOpen(tenantId)) {
      sendNoStoreError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Tenant audit ledger circuit breaker is open.',
        { degraded: resilience.isTenantDegraded(tenantId) }
      );
      return;
    }

    if (!resilience.consumeRateToken(tenantId)) {
      sendNoStoreError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant rate limit exceeded for E2EE audit ledger.'
      );
      return;
    }

    next();
  };

  router.get('/healthz', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      feature: 'R14-F18',
      mode: 'r08-zero-knowledge-e2ee-sensitive-vault-mode',
      table: AUDIT_LEDGER_TABLE,
      routes: ['/api/v2/e2ee-audit-ledger', F18_CLOUD_EVENT_SOURCE],
      timestamp: new Date().toISOString(),
    });
  });

  router.get(
    '/entries',
    readGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const limit = parseLimitParam(req.query.limit);

      try {
        const entries = await repository.listByTenant(tenantId, limit);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          entries,
          count: entries.length,
          degraded: resilience.isTenantDegraded(tenantId),
        });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to list E2EE audit ledger entries.'
        );
      }
    }
  );

  router.get(
    '/entries/:id',
    readGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendNoStoreError(res, 400, 'INVALID_ID', 'Entry id is required.');
        return;
      }

      try {
        const entry = await repository.getById(tenantId, id);
        if (!entry) {
          sendNoStoreError(
            res,
            404,
            'NOT_FOUND',
            'E2EE audit ledger entry not found.'
          );
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ entry });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to fetch E2EE audit ledger entry.'
        );
      }
    }
  );

  router.post(
    '/entries',
    writeGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const principal = authReq.prodPrincipal!;
      const tenantId = principal.tenantId;
      const actorId = principal.actorId;

      const parsed = createEntrySchema.safeParse(req.body);
      if (!parsed.success) {
        sendNoStoreError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Invalid E2EE audit ledger entry payload.',
          { issues: parsed.error.issues }
        );
        return;
      }

      const headerIdempotencyKey = req.header('idempotency-key')?.trim();
      const idempotencyKey =
        headerIdempotencyKey && headerIdempotencyKey.length > 0
          ? headerIdempotencyKey
          : (parsed.data.idempotencyKey ?? randomUUID());

      try {
        const secret = resolveSecret();
        const plaintext = serializeSensitivePayload(
          parsed.data.sensitivePayload
        );
        const sealed = encryptAes256Gcm(plaintext, secret);

        const { entry, replayed } = await repository.appendOrReplayEntry({
          tenantId,
          actorId,
          vaultScope: parsed.data.vaultScope,
          action: parsed.data.action,
          keyVersion: parsed.data.keyVersion,
          ciphertextB64: sealed.ciphertext,
          ivB64: sealed.iv,
          authTagB64: sealed.authTag,
          idempotencyKey,
          metadata: parsed.data.metadata,
        });

        const cloudEvent = buildCloudEvent(
          F18_CLOUD_EVENT_TYPE,
          F18_CLOUD_EVENT_SOURCE,
          entry.id,
          {
            tenantId: entry.tenantId,
            actorId: entry.actorId,
            entryId: entry.id,
            vaultScope: entry.vaultScope,
            action: entry.action,
            keyVersion: entry.keyVersion,
            prevHash: entry.prevHash,
            entryHash: entry.entryHash,
            replayed,
          }
        );

        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Idempotent-Replay', replayed ? 'true' : 'false');
        res.status(replayed ? 200 : 201).json({
          entry,
          replayed,
          cloudEvent,
        });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to seal and append E2EE audit ledger entry.'
        );
      }
    }
  );

  router.post(
    '/entries/:id/verify',
    readGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const principal = authReq.prodPrincipal!;
      const tenantId = principal.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendNoStoreError(res, 400, 'INVALID_ID', 'Entry id is required.');
        return;
      }

      try {
        const entry = await repository.getById(tenantId, id);
        if (!entry) {
          sendNoStoreError(
            res,
            404,
            'NOT_FOUND',
            'E2EE audit ledger entry not found.'
          );
          return;
        }

        if (entry.actorId !== principal.actorId) {
          sendNoStoreError(
            res,
            403,
            'FORBIDDEN_OWNER',
            'Only the verified entry owner can run E2EE round-trip verification.'
          );
          return;
        }

        const expectedHash = computeAuditEntryHash({
          tenantId: entry.tenantId,
          actorId: entry.actorId,
          vaultScope: entry.vaultScope,
          action: entry.action,
          keyVersion: entry.keyVersion,
          ciphertextB64: entry.ciphertextB64,
          ivB64: entry.ivB64,
          authTagB64: entry.authTagB64,
          prevHash: entry.prevHash,
          idempotencyKey: entry.idempotencyKey,
        });
        const hashChainValid = expectedHash === entry.entryHash;
        const { decryptionValid, decryptedPayload } = tryDecryptEnvelope(
          {
            ciphertext: entry.ciphertextB64,
            iv: entry.ivB64,
            authTag: entry.authTagB64,
          },
          resolveSecret()
        );

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          verified: hashChainValid && decryptionValid,
          hashChainValid,
          decryptionValid,
          entryId: entry.id,
          prevHash: entry.prevHash,
          entryHash: entry.entryHash,
          decryptedPayload:
            hashChainValid && decryptionValid ? decryptedPayload : null,
        });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to verify E2EE audit ledger entry.'
        );
      }
    }
  );

  router.patch(
    '/entries/:id',
    writeGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendNoStoreError(res, 400, 'INVALID_ID', 'Entry id is required.');
        return;
      }

      const parsed = patchEntrySchema.safeParse(req.body);
      if (!parsed.success) {
        sendNoStoreError(
          res,
          400,
          'INVALID_PAYLOAD',
          'Invalid E2EE audit ledger update payload.',
          { issues: parsed.error.issues }
        );
        return;
      }

      const expectedVersion =
        parsed.data.expectedVersion ?? parsed.data.expected_version!;

      try {
        const existing = await repository.getById(tenantId, id);
        if (!existing) {
          sendNoStoreError(
            res,
            404,
            'NOT_FOUND',
            'E2EE audit ledger entry not found.'
          );
          return;
        }

        const updated = await repository.updateWithOptimisticLock({
          tenantId,
          id,
          expectedVersion,
          status: parsed.data.status as AuditLedgerStatus | undefined,
          metadata: parsed.data.metadata,
        });

        if (!updated) {
          sendNoStoreError(
            res,
            409,
            'VERSION_CONFLICT',
            'Optimistic lock version mismatch.',
            { currentVersion: existing.version }
          );
          return;
        }

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ entry: updated });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to update E2EE audit ledger entry.'
        );
      }
    }
  );

  router.delete(
    '/entries/:id',
    writeGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendNoStoreError(res, 400, 'INVALID_ID', 'Entry id is required.');
        return;
      }

      try {
        const deleted = await repository.softDelete(tenantId, id);
        if (!deleted) {
          sendNoStoreError(
            res,
            404,
            'NOT_FOUND',
            'E2EE audit ledger entry not found.'
          );
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ deleted: true, id });
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to soft-delete E2EE audit ledger entry.'
        );
      }
    }
  );

  router.get(
    '/entries/:id/stream',
    readGuard,
    enforceTenantResilience,
    async (req: Request, res: Response): Promise<void> => {
      const authReq = req as AuthenticatedProdRequest;
      const tenantId = authReq.prodPrincipal!.tenantId;
      const id = String(req.params.id ?? '').trim();
      if (!id) {
        sendNoStoreError(res, 400, 'INVALID_ID', 'Entry id is required.');
        return;
      }

      try {
        const entry = await repository.getById(tenantId, id);
        if (!entry) {
          sendNoStoreError(
            res,
            404,
            'NOT_FOUND',
            'E2EE audit ledger entry not found.'
          );
          return;
        }

        const cloudEvent = buildCloudEvent(
          F18_CLOUD_EVENT_TYPE,
          F18_CLOUD_EVENT_SOURCE,
          entry.id,
          {
            tenantId: entry.tenantId,
            actorId: entry.actorId,
            entryId: entry.id,
            vaultScope: entry.vaultScope,
            action: entry.action,
            keyVersion: entry.keyVersion,
            prevHash: entry.prevHash,
            entryHash: entry.entryHash,
            status: entry.status,
            version: entry.version,
          }
        );

        writeSseEvents(res, [
          {
            event: 'ledger.snapshot',
            data: cloudEvent,
          },
          {
            event: 'ledger.chain',
            data: {
              entryId: entry.id,
              prevHash: entry.prevHash,
              entryHash: entry.entryHash,
              version: entry.version,
              status: entry.status,
            },
          },
        ]);
      } catch {
        const opened = resilience.recordFailure(tenantId);
        sendNoStoreError(
          res,
          opened ? 503 : 500,
          opened ? 'CIRCUIT_OPEN' : 'INTERNAL_ERROR',
          'Failed to stream E2EE audit ledger entry.'
        );
      }
    }
  );

  return router;
}

export default createF18E2eeAuditLedgerRouter();
