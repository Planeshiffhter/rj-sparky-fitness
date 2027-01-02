import type { Response } from 'express';
import type { AuthenticatedProdRequest } from '../../middleware/prodAuthGuard.js';
import { computeSha256Hex } from './batch1Runtime.js';

type SnapshotEvent = { event: string; data: unknown };

/**
 * Resume the unread suffix only if the same actor still sees the same revision.
 * On a new revision the client replaces its view with the entire snapshot.
 * Do not include transient CloudEvent IDs or delivery timestamps in revisions.
 */
export function streamSnapshot(
  req: AuthenticatedProdRequest,
  res: Response,
  feature: string,
  revision: unknown,
  events: readonly SnapshotEvent[]
) {
  res.setHeader('Cache-Control', 'no-store');
  const p = req.prodPrincipal;
  if (!p) {
    res.sendStatus(401);
    return;
  }
  const prefix = computeSha256Hex([
    feature,
    p.tenantId,
    p.actorId,
    revision,
    events.length,
  ]);
  const last = req.header('last-event-id');
  const match = last?.match(/^([0-9a-f]{64}):([1-9][0-9]{0,7})$/);
  const start = match?.[1] === prefix ? Number(match[2]) : 0;
  if ((last && !match) || start > events.length) {
    res.status(400).json({
      error: {
        code: 'INVALID_STREAM_CURSOR',
        message: 'Invalid event cursor.',
      },
    });
    return;
  }
  if (start === events.length) {
    res.status(204).end();
    return;
  }
  if (events.some((item) => !/^[a-zA-Z0-9_.:-]+$/.test(item.event)))
    throw new Error('Invalid event name');
  res.status(200).setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('X-Accel-Buffering', 'no');
  res.write('retry: 2000\n');
  for (const [index, item] of events.entries()) {
    if (index < start) continue;
    if (res.destroyed || res.writableEnded) return;
    res.write(
      'id: ' +
        prefix +
        ':' +
        String(index + 1) +
        '\nevent: ' +
        item.event +
        '\ndata: ' +
        JSON.stringify(item.data) +
        '\n\n'
    );
  }
  res.end();
}
