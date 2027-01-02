import { channel } from 'node:diagnostics_channel';
import { z } from 'zod';

export interface PermissionTuple {
  tenantId: string;
  objectType: string;
  objectId: string;
  relation: string;
  subjectId: string;
}
type Decision = 'allow' | 'deny' | 'unavailable';
const decisions = channel('sparky.authzed.check');
const responseSchema = z.object({
  permissionship: z.enum([
    'PERMISSIONSHIP_HAS_PERMISSION',
    'PERMISSIONSHIP_NO_PERMISSION',
    'PERMISSIONSHIP_CONDITIONAL_PERMISSION',
  ]),
});
const namespaced = (tenant: string, id: string) =>
  tenant + ':' + Buffer.from(id).toString('base64url');

// PostgreSQL is always authoritative for local denials. A configured R22
// service must independently authorize every otherwise permitted action.
export async function checkAuthzed(tuple: PermissionTuple): Promise<Decision> {
  const endpoint = process.env.SPARKY_FITNESS_AUTHZED_URL;
  const token = process.env.SPARKY_FITNESS_AUTHZED_TOKEN;
  if (endpoint === undefined && token === undefined) return 'allow';
  let decision: Decision = 'unavailable';
  const start = performance.now();
  try {
    if (!endpoint || !token?.trim()) return decision;
    const url = new URL(endpoint);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(
          url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        ))
    )
      return decision;
    url.pathname = url.pathname.replace(/\/$/, '') + '/v1/permissions/check';
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(400),
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({
        consistency: { fullyConsistent: true },
        resource: {
          objectType: tuple.objectType,
          objectId: namespaced(tuple.tenantId, tuple.objectId),
        },
        permission: tuple.relation,
        subject: {
          object: {
            objectType: 'user',
            objectId: namespaced(tuple.tenantId, tuple.subjectId),
          },
        },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return decision;
    }
    const data = responseSchema.parse(await response.json());
    decision =
      data.permissionship === 'PERMISSIONSHIP_HAS_PERMISSION'
        ? 'allow'
        : 'deny';
    return decision;
  } catch {
    return 'unavailable';
  } finally {
    decisions.publish({ decision, durationMs: performance.now() - start });
  }
}
