import { checkAuthzed } from '../auth/rebac/r22Authzed.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isReadOnlyApiKeyPermissions } from '@workspace/shared';
import { resolveRequiredSigningSecret } from '../core/prod/signingSecret.js';
import { getClient, withFixedActor } from '../db/poolManager.js';

export type ProdRole = 'owner' | 'admin' | 'coach' | 'member' | 'viewer';

export interface VerifiedPrincipal {
  actorId: string;
  tenantId: string;
  roles: ProdRole[];
  authMethod: 'session' | 'api_key' | 'signed_bearer';
  apiKeyReadOnly: boolean;
}

export interface AuthQueryResult {
  rows: Record<string, unknown>[];
}

export interface AuthDbExecutor {
  query: (sql: string, params?: unknown[]) => Promise<AuthQueryResult>;
}

export interface ProdAuthGuardOptions {
  requiredRoles?: ProdRole[];
  /** A server-owned route identifier, never taken from request parameters. */
  feature?: string;
  requireWriteAccess?: boolean;
  dbExecutor?: AuthDbExecutor;
  signingSecret?: string;
}

export interface AuthenticatedProdRequest extends Request {
  prodPrincipal?: VerifiedPrincipal;
}

const ROLE_PRIORITY: Record<ProdRole, number> = {
  viewer: 1,
  member: 2,
  coach: 3,
  admin: 4,
  owner: 5,
};

const VALID_ROLES = new Set<ProdRole>([
  'owner',
  'admin',
  'coach',
  'member',
  'viewer',
]);

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export const resolveValidatedSigningSecret = resolveRequiredSigningSecret;

export function signHmacToken(
  payload: { sub: string; tenantId: string; roles: ProdRole[]; exp: number },
  secret: string
): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const sig = createHmac('sha256', resolveRequiredSigningSecret(secret))
    .update(encoded, 'utf8')
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyHmacToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): { sub: string; tenantId: string; roles: ProdRole[] } | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) {
    return null;
  }
  const expectedSig = createHmac('sha256', resolveRequiredSigningSecret(secret))
    .update(encoded, 'utf8')
    .digest('base64url');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    const sub = typeof parsed.sub === 'string' ? parsed.sub : '';
    const tenantId = typeof parsed.tenantId === 'string' ? parsed.tenantId : '';
    const exp = typeof parsed.exp === 'number' ? parsed.exp : 0;
    const rawRoles = Array.isArray(parsed.roles) ? parsed.roles : [];
    const roles = rawRoles.filter(
      (r): r is ProdRole =>
        typeof r === 'string' && VALID_ROLES.has(r as ProdRole)
    );
    if (
      !sub ||
      !tenantId ||
      !Number.isSafeInteger(exp) ||
      exp * 1000 <= nowMs ||
      roles.length === 0
    ) {
      return null;
    }
    return { sub, tenantId, roles };
  } catch {
    return null;
  }
}

function sendGuardError(
  res: Response,
  status: number,
  code: string,
  message: string
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ error: { code, message } });
}

function hasRequiredRole(
  userRoles: ProdRole[],
  requiredRoles: ProdRole[]
): boolean {
  if (userRoles.length === 0) {
    return false;
  }
  if (requiredRoles.length === 0) {
    return true;
  }
  const maxUser = Math.max(...userRoles.map((r) => ROLE_PRIORITY[r]));
  const minRequired = Math.min(...requiredRoles.map((r) => ROLE_PRIORITY[r]));
  return maxUser >= minRequired;
}

async function lookupApiKeyPrincipal(
  rawKey: string,
  executor?: AuthDbExecutor
): Promise<VerifiedPrincipal | null> {
  const keyHash = sha256Hex(rawKey);
  const querySql = `
    SELECT id, reference_id, permissions, enabled, expires_at
    FROM public.api_key
    WHERE key = $1
    LIMIT 1
  `;

  // Live requests already passed Better Auth, which owns key verification,
  // revocation and request accounting. Never bypass it with an owner pool.
  if (!executor) return null;
  const { rows } = await executor.query(querySql, [keyHash]);
  const row = rows[0];
  if (!row) {
    return null;
  }
  if (row.enabled !== true) {
    return null;
  }
  if (typeof row.expires_at === 'string' || row.expires_at instanceof Date) {
    const expMs = new Date(row.expires_at).getTime();
    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      return null;
    }
  }
  const refId = typeof row.reference_id === 'string' ? row.reference_id : '';
  if (!refId) {
    return null;
  }

  let roles: ProdRole[] = ['member'];
  let readOnly = isReadOnlyApiKeyPermissions(row.permissions);
  if (typeof row.permissions === 'string') {
    try {
      const parsed = JSON.parse(row.permissions) as Record<string, unknown>;
      if (readOnly || parsed.readOnly === true) {
        readOnly = true;
        roles = ['viewer'];
      } else if (Array.isArray(parsed.roles)) {
        const mapped = parsed.roles.filter(
          (r): r is ProdRole =>
            typeof r === 'string' && VALID_ROLES.has(r as ProdRole)
        );
        if (mapped.length > 0) {
          roles = mapped;
        }
      }
    } catch {
      return null;
    }
  }

  return {
    actorId: refId,
    tenantId: refId,
    roles,
    authMethod: 'api_key',
    apiKeyReadOnly: readOnly,
  };
}

function resolveSessionPrincipal(req: Request): VerifiedPrincipal | null {
  const authUserId = req.authenticatedUserId;
  const activeUserId = req.activeUserId ?? authUserId;
  if (!authUserId || !activeUserId) {
    return null;
  }
  const userObj = (req.user ?? {}) as Record<string, unknown>;
  const rawRole = typeof userObj.role === 'string' ? userObj.role : 'member';
  const roles: ProdRole[] = VALID_ROLES.has(rawRole as ProdRole)
    ? [rawRole as ProdRole]
    : ['member'];
  if (req.apiKeyReadOnly) {
    return {
      actorId: authUserId,
      tenantId: activeUserId,
      roles: ['viewer'],
      authMethod: 'session',
      apiKeyReadOnly: true,
    };
  }
  return {
    actorId: authUserId,
    tenantId: activeUserId,
    roles,
    authMethod: 'session',
    apiKeyReadOnly: false,
  };
}

export function createProdAuthGuard(
  options: ProdAuthGuardOptions = {}
): RequestHandler {
  const requiredRoles = options.requiredRoles ?? ['member'];

  return async (
    req: AuthenticatedProdRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');

    // Never trust spoofable raw role/permission headers
    if (req.header('x-actor-roles') || req.header('x-actor-permissions')) {
      sendGuardError(
        res,
        401,
        'UNAUTHENTICATED',
        'Spoofable role or permission headers are not accepted.'
      );
      return;
    }

    const write =
      Boolean(options.requireWriteAccess) ||
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    let principal: VerifiedPrincipal | null =
      req.prodPrincipal ?? resolveSessionPrincipal(req);

    if (!principal) {
      const apiKeyHeader = req.header('x-api-key');
      if (apiKeyHeader && apiKeyHeader.trim().length > 0) {
        try {
          principal = await lookupApiKeyPrincipal(
            apiKeyHeader.trim(),
            options.dbExecutor
          );
        } catch {
          sendGuardError(
            res,
            401,
            'UNAUTHENTICATED',
            'Unable to verify API key.'
          );
          return;
        }
      }
    }

    if (!principal) {
      const authHeader = req.header('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        try {
          const secret = resolveValidatedSigningSecret(options.signingSecret);
          const verified = verifyHmacToken(token, secret);
          if (verified) {
            principal = {
              actorId: verified.sub,
              tenantId: verified.tenantId,
              roles: verified.roles,
              authMethod: 'signed_bearer',
              apiKeyReadOnly: false,
            };
          }
        } catch {
          sendGuardError(
            res,
            401,
            'UNAUTHENTICATED',
            'Token verification failed.'
          );
          return;
        }
      }
    }

    if (!principal) {
      sendGuardError(
        res,
        401,
        'UNAUTHENTICATED',
        'Valid server-verified credentials are required.'
      );
      return;
    }

    // Fail-closed on cross-tenant mismatch in header or delegated context
    const claimedTenantHeader = req.header('x-tenant-id');
    if (claimedTenantHeader && claimedTenantHeader !== principal.tenantId) {
      sendGuardError(
        res,
        403,
        'TENANT_HEADER_MISMATCH',
        'Claimed x-tenant-id does not match authenticated tenant.'
      );
      return;
    }

    const claimedActor = req.header('x-actor-id');
    if (claimedActor && claimedActor !== principal.actorId) {
      sendGuardError(
        res,
        403,
        'ACTOR_HEADER_MISMATCH',
        'Actor does not match credentials.'
      );
      return;
    }
    if (principal.actorId !== principal.tenantId && !req.prodPrincipal) {
      const feature = options.feature;
      if (
        feature &&
        ['f05', 'f49', 'f61', 'f64'].includes(feature) &&
        principal.authMethod === 'session' &&
        !req.header('x-api-key') &&
        hasRequiredRole(principal.roles, ['coach'])
      ) {
        try {
          const client = await getClient(principal.tenantId, principal.actorId);
          try {
            const result: AuthQueryResult = await client.query(
              'SELECT public.r14_has_delegation($1,$2,$3) AS allowed',
              [principal.tenantId, feature, write]
            );
            if (result.rows[0]?.allowed !== true) {
              sendGuardError(
                res,
                403,
                'TENANT_MISMATCH',
                'Delegated access is forbidden.'
              );
              return;
            }
          } finally {
            client.release();
          }
          const remote = await checkAuthzed({
            tenantId: principal.tenantId,
            subjectId: principal.actorId,
            objectType: 'fitness_feature',
            objectId: feature,
            relation: write ? 'write' : 'read',
          });
          if (remote === 'unavailable') {
            sendGuardError(
              res,
              503,
              'DELEGATION_UNAVAILABLE',
              'Cannot verify access.'
            );
            return;
          }
          if (remote === 'allow') req.prodPrincipal = principal;
        } catch {
          sendGuardError(
            res,
            503,
            'DELEGATION_UNAVAILABLE',
            'Cannot verify access.'
          );
          return;
        }
      }
      if (!req.prodPrincipal) {
        sendGuardError(
          res,
          403,
          'TENANT_MISMATCH',
          'Cross-tenant or delegated access is forbidden for this endpoint.'
        );
        return;
      }
    }
    if (
      write &&
      (principal.apiKeyReadOnly ||
        !hasRequiredRole(principal.roles, ['member']))
    ) {
      sendGuardError(
        res,
        403,
        'FORBIDDEN_ROLE',
        'Read-only API key cannot perform write operations.'
      );
      return;
    }

    if (!hasRequiredRole(principal.roles, requiredRoles)) {
      sendGuardError(
        res,
        403,
        'FORBIDDEN_ROLE',
        'Insufficient role for this operation.'
      );
      return;
    }

    req.prodPrincipal = principal;
    req.authenticatedUserId = principal.actorId;
    req.activeUserId = principal.tenantId;
    withFixedActor(principal.actorId, next);
  };
}
