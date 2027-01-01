import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolveRequiredSigningSecret } from '../prod/signingSecret.js';

const bodies = new WeakMap<IncomingMessage, Buffer>();
export function captureWearableBody(
  req: IncomingMessage,
  _res: ServerResponse,
  body: Buffer
) {
  if (
    /^\/api\/v2\/(?:wearable-sync|rj_sparky_fitness\/apple-health-garmin-wearable-sync)(?:[/?]|$)/i.test(
      req.url ?? ''
    )
  )
    bodies.set(req, body);
}
export function verifyWearableBody(
  req: IncomingMessage,
  tenant: string,
  signingSecret?: string,
  id?: string
) {
  const signature = req.headers['x-webhook-signature'];
  const raw = bodies.get(req);
  if (
    !raw ||
    typeof signature !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(signature)
  )
    return false;
  try {
    const scope = id ? tenant + '\n' + id : tenant;
    const mac = createHmac(
      'sha256',
      resolveRequiredSigningSecret(
        signingSecret ??
          process.env.SPARKY_FITNESS_WEARABLE_WEBHOOK_SECRET ??
          ''
      )
    )
      .update(scope + '\n')
      .update(raw)
      .digest();
    return timingSafeEqual(mac, Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}
