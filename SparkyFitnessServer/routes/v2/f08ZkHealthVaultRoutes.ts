import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  buildCloudEvent,
  computeSha256Hex,
  decryptAes256Gcm,
  encryptAes256Gcm,
  TenantResilienceController,
  writeSseEvents,
} from '../../core/prod/batch1Runtime.js';
import {
  createProdAuthGuard,
  resolveValidatedSigningSecret,
  type AuthDbExecutor,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
import {
  F08ZkHealthVaultRepository,
  type F08VaultRecordCategory,
  type F08ZkHealthVaultRow,
} from '../../core/zero-knowledge/f08ZkHealthVaultRepository.js';

const VAULT_CLOUD_EVENT_TYPE =
  'com.vitatalent.r14.zero_knowledge_private_health_vault.v1';
const VAULT_CLOUD_EVENT_SOURCE = '/api/v2/zk-health-vault';

const VaultCategorySchema = z.enum([
  'labs',
  'genomics',
  'medications',
  'clinical_notes',
  'biometrics',
  'other',
]);

const SecretPayloadSchema = z.union([
  z.string().min(1).max(32768),
  z
    .record(z.string(), z.unknown())
    .refine((obj) => Object.keys(obj).length > 0, {
      message: 'secret_payload object must contain at least one field.',
    }),
]);

export const F08CreateVaultEntrySchema = z.object({
  record_label: z.string().trim().min(1).max(160),
  record_category: VaultCategorySchema.default('other'),
  secret_payload: SecretPayloadSchema,
  capability_scope: z.string().trim().min(1).max(128).default('owner:unseal'),
  key_version: z.number().int().min(1).max(1000).default(1),
});

export const F08UpdateVaultEntrySchema = z
  .object({
    expected_version: z.number().int().positive(),
    record_label: z.string().trim().min(1).max(160).optional(),
    record_category: VaultCategorySchema.optional(),
    secret_payload: SecretPayloadSchema.optional(),
    capability_scope: z.string().trim().min(1).max(128).optional(),
    rotate_key: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.record_label !== undefined ||
      data.record_category !== undefined ||
      data.secret_payload !== undefined ||
      data.capability_scope !== undefined ||
      data.rotate_key === true,
    {
      message:
        'At least one mutable field or rotate_key=true must be provided.',
    }
  );

export const F08UnsealVaultEntrySchema = z
  .object({
    reason: z.string().trim().min(1).max(256).optional(),
  })
  .optional();

const ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface F08ZkHealthVaultRouterDeps {
  repository?: F08ZkHealthVaultRepository;
  authDbExecutor?: AuthDbExecutor;
  signingSecret?: string;
  resilience?: TenantResilienceController;
}

export interface F08SealedVaultMetadata {
  id: string;
  tenant_id: string;
  owner_actor_id: string;
  record_label: string;
  record_category: F08VaultRecordCategory;
  encryption: {
    algorithm: 'aes-256-gcm';
    ciphertext_b64: string;
    iv_b64: string;
    auth_tag_b64: string;
    key_version: number;
  };
  capability_scope: string;
  audit_checksum: string;
  status: F08ZkHealthVaultRow['status'];
  version: number;
  created_at: string;
  updated_at: string;
}

function sendVaultError(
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

function deriveTenantVaultKey(
  tenantId: string,
  keyVersion: number,
  signingSecret?: string
): string {
  const rootSecret = resolveValidatedSigningSecret(signingSecret);
  return computeSha256Hex(
    `${rootSecret}:${tenantId}:r14-f08-zk-health-vault:v${keyVersion}`
  );
}

function toSealedMetadata(row: F08ZkHealthVaultRow): F08SealedVaultMetadata {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    owner_actor_id: row.owner_actor_id,
    record_label: row.record_label,
    record_category: row.record_category,
    encryption: {
      algorithm: 'aes-256-gcm',
      ciphertext_b64: row.ciphertext_b64,
      iv_b64: row.iv_b64,
      auth_tag_b64: row.auth_tag_b64,
      key_version: row.key_version,
    },
    capability_scope: row.capability_scope,
    audit_checksum: row.audit_checksum,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function createF08ZkHealthVaultRouter(
  deps: F08ZkHealthVaultRouterDeps = {}
): Router {
  const router = Router();
  const repo = deps.repository ?? new F08ZkHealthVaultRepository();
  const resilience = deps.resilience ?? new TenantResilienceController();

  const readGuard = createProdAuthGuard({
    requiredRoles: ['viewer'],
    requireWriteAccess: false,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const writeGuard = createProdAuthGuard({
    requiredRoles: ['member'],
    requireWriteAccess: true,
    dbExecutor: deps.authDbExecutor,
    signingSecret: deps.signingSecret,
  });

  const handleHealthz: RequestHandler = (
    req: AuthenticatedProdRequest,
    res: Response
  ): void => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;
    const degraded = resilience.isTenantDegraded(tenantId);
    const circuitOpen = resilience.isCircuitOpen(tenantId);
    res.status(200).json({
      feature: 'R14-F08',
      status: degraded || circuitOpen ? 'degraded' : 'healthy',
      tenant_id: tenantId,
      degraded,
      circuit_open: circuitOpen,
      timestamp: new Date().toISOString(),
    });
  };

  const handleList: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      res.status(200).json({
        data: [],
        count: 0,
        degraded: true,
        circuit_open: true,
      });
      return;
    }

    const queryParsed = ListQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      sendVaultError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid list query parameters.',
        queryParsed.error.flatten()
      );
      return;
    }

    try {
      const rows = await repo.listByTenant(tenantId, queryParsed.data.limit);
      res.status(200).json({
        data: rows.map(toSealedMetadata),
        count: rows.length,
        degraded: resilience.isTenantDegraded(tenantId),
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to list sealed health vault entries.'
      );
    }
  };

  const handleGetById: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendVaultError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Zero-knowledge health vault is temporarily degraded for this tenant.'
      );
      return;
    }

    const id = extractParamId(req.params.id);
    if (!id) {
      sendVaultError(res, 400, 'VALIDATION_ERROR', 'Entry id is required.');
      return;
    }

    try {
      const row = await repo.getById(tenantId, id);
      if (!row) {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }
      res.status(200).json({
        data: toSealedMetadata(row),
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to retrieve sealed health vault entry.'
      );
    }
  };

  const handleCreate: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId, actorId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendVaultError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Zero-knowledge health vault is temporarily degraded for this tenant.'
      );
      return;
    }

    const parsed = F08CreateVaultEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      sendVaultError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid vault entry payload.',
        parsed.error.flatten()
      );
      return;
    }

    const idempotencyKey =
      req.header('idempotency-key')?.trim() || `auto-${randomUUID()}`;

    try {
      const derivedKey = deriveTenantVaultKey(
        tenantId,
        parsed.data.key_version,
        deps.signingSecret
      );
      const serializedPlaintext = JSON.stringify(parsed.data.secret_payload);
      const sealed = encryptAes256Gcm(serializedPlaintext, derivedKey);
      const auditChecksum = computeSha256Hex({
        tenantId,
        ownerActorId: actorId,
        recordLabel: parsed.data.record_label,
        recordCategory: parsed.data.record_category,
        ciphertextB64: sealed.ciphertext,
        ivB64: sealed.iv,
        authTagB64: sealed.authTag,
        keyVersion: parsed.data.key_version,
        capabilityScope: parsed.data.capability_scope,
      });

      const result = await repo.createOrReplayEntry({
        tenantId,
        ownerActorId: actorId,
        idempotencyKey,
        recordLabel: parsed.data.record_label,
        recordCategory: parsed.data.record_category,
        ciphertextB64: sealed.ciphertext,
        ivB64: sealed.iv,
        authTagB64: sealed.authTag,
        keyVersion: parsed.data.key_version,
        capabilityScope: parsed.data.capability_scope,
        auditChecksum,
      });

      const cloudEvent = buildCloudEvent(
        VAULT_CLOUD_EVENT_TYPE,
        VAULT_CLOUD_EVENT_SOURCE,
        result.entry.id,
        {
          action: result.replayed ? 'entry.replayed' : 'entry.sealed',
          entry_id: result.entry.id,
          tenant_id: result.entry.tenant_id,
          record_category: result.entry.record_category,
          key_version: result.entry.key_version,
          capability_scope: result.entry.capability_scope,
          audit_checksum: result.entry.audit_checksum,
          version: result.entry.version,
          idempotent_replay: result.replayed,
        }
      );

      res.status(result.replayed ? 200 : 201).json({
        idempotent_replay: result.replayed,
        data: toSealedMetadata(result.entry),
        cloud_event: cloudEvent,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to seal health vault entry.'
      );
    }
  };

  const handleUnseal: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId, actorId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendVaultError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Zero-knowledge health vault is temporarily degraded for this tenant.'
      );
      return;
    }

    const id = extractParamId(req.params.id);
    if (!id) {
      sendVaultError(res, 400, 'VALIDATION_ERROR', 'Entry id is required.');
      return;
    }

    const bodyParsed = F08UnsealVaultEntrySchema.safeParse(
      req.body && Object.keys(req.body as Record<string, unknown>).length > 0
        ? req.body
        : undefined
    );
    if (!bodyParsed.success) {
      sendVaultError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid unseal request payload.',
        bodyParsed.error.flatten()
      );
      return;
    }

    try {
      const entry = await repo.getById(tenantId, id);
      if (!entry) {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }

      if (entry.owner_actor_id !== actorId || entry.tenant_id !== tenantId) {
        sendVaultError(
          res,
          403,
          'FORBIDDEN_OWNER',
          'Only the authenticated vault owner may unseal this entry.'
        );
        return;
      }

      const derivedKey = deriveTenantVaultKey(
        tenantId,
        entry.key_version,
        deps.signingSecret
      );
      const plaintextJson = decryptAes256Gcm(
        {
          ciphertext: entry.ciphertext_b64,
          iv: entry.iv_b64,
          authTag: entry.auth_tag_b64,
        },
        derivedKey
      );
      const unsealedPayload = JSON.parse(plaintextJson) as unknown;

      res.status(200).json({
        id: entry.id,
        tenant_id: entry.tenant_id,
        record_label: entry.record_label,
        record_category: entry.record_category,
        key_version: entry.key_version,
        capability_scope: entry.capability_scope,
        audit_checksum: entry.audit_checksum,
        version: entry.version,
        unsealed_payload: unsealedPayload,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'UNSEAL_FAILED',
        'Failed to unseal health vault entry.'
      );
    }
  };

  const handleUpdate: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId, actorId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    if (resilience.isCircuitOpen(tenantId)) {
      sendVaultError(
        res,
        503,
        'CIRCUIT_OPEN',
        'Zero-knowledge health vault is temporarily degraded for this tenant.'
      );
      return;
    }

    const id = extractParamId(req.params.id);
    if (!id) {
      sendVaultError(res, 400, 'VALIDATION_ERROR', 'Entry id is required.');
      return;
    }

    const parsed = F08UpdateVaultEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      sendVaultError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid vault entry update payload.',
        parsed.error.flatten()
      );
      return;
    }

    try {
      const current = await repo.getById(tenantId, id);
      if (!current) {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }

      if (current.owner_actor_id !== actorId) {
        sendVaultError(
          res,
          403,
          'FORBIDDEN_OWNER',
          'Only the authenticated vault owner may rotate or update this entry.'
        );
        return;
      }

      let ciphertextB64: string | undefined;
      let ivB64: string | undefined;
      let authTagB64: string | undefined;
      let nextKeyVersion: number | undefined;
      let nextStatus: 'sealed' | 'rotated' | undefined;

      if (
        parsed.data.secret_payload !== undefined ||
        parsed.data.rotate_key === true
      ) {
        const targetKeyVersion = parsed.data.rotate_key
          ? current.key_version + 1
          : current.key_version;
        let plaintextToSeal: string;
        if (parsed.data.secret_payload !== undefined) {
          plaintextToSeal = JSON.stringify(parsed.data.secret_payload);
        } else {
          const oldKey = deriveTenantVaultKey(
            tenantId,
            current.key_version,
            deps.signingSecret
          );
          plaintextToSeal = decryptAes256Gcm(
            {
              ciphertext: current.ciphertext_b64,
              iv: current.iv_b64,
              authTag: current.auth_tag_b64,
            },
            oldKey
          );
        }
        const newKey = deriveTenantVaultKey(
          tenantId,
          targetKeyVersion,
          deps.signingSecret
        );
        const reEncrypted = encryptAes256Gcm(plaintextToSeal, newKey);
        ciphertextB64 = reEncrypted.ciphertext;
        ivB64 = reEncrypted.iv;
        authTagB64 = reEncrypted.authTag;
        nextKeyVersion = targetKeyVersion;
        nextStatus = parsed.data.rotate_key ? 'rotated' : 'sealed';
      }

      const auditChecksum = computeSha256Hex({
        id,
        tenantId,
        ownerActorId: actorId,
        recordLabel: parsed.data.record_label ?? current.record_label,
        recordCategory: parsed.data.record_category ?? current.record_category,
        ciphertextB64: ciphertextB64 ?? current.ciphertext_b64,
        ivB64: ivB64 ?? current.iv_b64,
        authTagB64: authTagB64 ?? current.auth_tag_b64,
        keyVersion: nextKeyVersion ?? current.key_version,
        capabilityScope:
          parsed.data.capability_scope ?? current.capability_scope,
        expectedVersion: parsed.data.expected_version,
      });

      const result = await repo.updateWithOptimisticLock({
        id,
        tenantId,
        expectedVersion: parsed.data.expected_version,
        recordLabel: parsed.data.record_label,
        recordCategory: parsed.data.record_category,
        ciphertextB64,
        ivB64,
        authTagB64,
        keyVersion: nextKeyVersion,
        capabilityScope: parsed.data.capability_scope,
        status: nextStatus,
        auditChecksum,
      });

      if (result.kind === 'NOT_FOUND') {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }

      if (result.kind === 'CONFLICT') {
        sendVaultError(
          res,
          409,
          'VERSION_CONFLICT',
          'Vault entry version conflict; refresh and retry with latest expected_version.'
        );
        return;
      }

      const cloudEvent = buildCloudEvent(
        VAULT_CLOUD_EVENT_TYPE,
        VAULT_CLOUD_EVENT_SOURCE,
        result.entry.id,
        {
          action: parsed.data.rotate_key ? 'entry.rotated' : 'entry.updated',
          entry_id: result.entry.id,
          tenant_id: result.entry.tenant_id,
          key_version: result.entry.key_version,
          capability_scope: result.entry.capability_scope,
          audit_checksum: result.entry.audit_checksum,
          version: result.entry.version,
        }
      );

      res.status(200).json({
        data: toSealedMetadata(result.entry),
        cloud_event: cloudEvent,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to update health vault entry.'
      );
    }
  };

  const handleDelete: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    const id = extractParamId(req.params.id);
    if (!id) {
      sendVaultError(res, 400, 'VALIDATION_ERROR', 'Entry id is required.');
      return;
    }

    try {
      const deleted = await repo.softDelete(tenantId, id);
      if (!deleted) {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }

      const cloudEvent = buildCloudEvent(
        VAULT_CLOUD_EVENT_TYPE,
        VAULT_CLOUD_EVENT_SOURCE,
        id,
        {
          action: 'entry.deleted',
          entry_id: id,
          tenant_id: tenantId,
        }
      );

      res.status(200).json({
        deleted: true,
        id,
        cloud_event: cloudEvent,
      });
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to delete health vault entry.'
      );
    }
  };

  const handleEntryStream: RequestHandler = async (
    req: AuthenticatedProdRequest,
    res: Response
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const principal = req.prodPrincipal;
    if (!principal) {
      sendVaultError(res, 401, 'UNAUTHENTICATED', 'Authentication required.');
      return;
    }
    const { tenantId } = principal;

    if (!resilience.consumeRateToken(tenantId)) {
      sendVaultError(
        res,
        429,
        'RATE_LIMITED',
        'Per-tenant zero-knowledge health vault rate limit exceeded.'
      );
      return;
    }

    const id = extractParamId(req.params.id);
    if (!id) {
      sendVaultError(res, 400, 'VALIDATION_ERROR', 'Entry id is required.');
      return;
    }

    try {
      const entry = await repo.getById(tenantId, id);
      if (!entry) {
        sendVaultError(res, 404, 'NOT_FOUND', 'Vault entry not found.');
        return;
      }

      writeSseEvents(res, [
        {
          event: 'vault.sealed_snapshot',
          data: toSealedMetadata(entry),
        },
        {
          event: 'vault.heartbeat',
          data: {
            feature: 'R14-F08',
            tenant_id: tenantId,
            entry_id: entry.id,
            degraded: resilience.isTenantDegraded(tenantId),
            circuit_open: resilience.isCircuitOpen(tenantId),
            timestamp: new Date().toISOString(),
          },
        },
      ]);
    } catch {
      resilience.recordFailure(tenantId);
      sendVaultError(
        res,
        500,
        'INTERNAL_ERROR',
        'Failed to stream health vault entry.'
      );
    }
  };

  router.get('/healthz', readGuard, handleHealthz);
  router.get('/entries', readGuard, handleList);
  router.post('/entries', writeGuard, handleCreate);
  router.get('/entries/:id/stream', readGuard, handleEntryStream);
  router.post('/entries/:id/unseal', writeGuard, handleUnseal);
  router.get('/entries/:id', readGuard, handleGetById);
  router.patch('/entries/:id', writeGuard, handleUpdate);
  router.delete('/entries/:id', writeGuard, handleDelete);

  return router;
}

export default createF08ZkHealthVaultRouter();
