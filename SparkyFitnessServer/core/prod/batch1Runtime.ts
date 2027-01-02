import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  hkdfSync,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { resolveRequiredSigningSecret } from './signingSecret.js';
export { resolveRequiredSigningSecret };
export { TenantResilienceController } from './tenantAdmission.js';
import type { Response } from 'express';

export interface QueryResultLike {
  rows: Record<string, unknown>[];
  rowCount?: number | null;
}

export interface DbClientLike {
  query: (sql: string, params?: unknown[]) => Promise<QueryResultLike>;
  release?: () => void;
}

export type DbClientFactory = (tenantId: string) => Promise<DbClientLike>;

export function computeSha256Hex(payload: unknown): string {
  const canonical =
    typeof payload === 'string' ? payload : JSON.stringify(payload);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function computeHmacSha256Hex(payload: string, secret: string): string {
  return createHmac('sha256', resolveRequiredSigningSecret(secret))
    .update(payload, 'utf8')
    .digest('hex');
}

export function verifyHmacSha256Hex(
  payload: string,
  providedHex: string,
  secret: string
): boolean {
  const expectedHex = computeHmacSha256Hex(payload, secret);
  const a = Buffer.from(providedHex, 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function deriveKey(secret: string, iv: Buffer): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      resolveRequiredSigningSecret(secret),
      iv,
      'sparkyfitness/r14/aes-256-gcm/v2',
      32
    )
  );
}

export function encryptAes256Gcm(
  plaintext: string,
  secret: string
): { ciphertext: string; iv: string; authTag: string } {
  const iv = randomBytes(12);
  const key = deriveKey(secret, iv);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return {
    ciphertext: Buffer.concat([Buffer.from('SFV2'), encrypted]).toString(
      'base64'
    ),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptAes256Gcm(
  bundle: { ciphertext: string; iv: string; authTag: string },
  secret: string
): string {
  const iv = Buffer.from(bundle.iv, 'base64');
  const tag = Buffer.from(bundle.authTag, 'base64');
  if (iv.length !== 12 || tag.length !== 16)
    throw new Error('Invalid AES-GCM parameters');
  const bytes = Buffer.from(bundle.ciphertext, 'base64');
  const v2 = bytes.subarray(0, 4).equals(Buffer.from('SFV2'));
  // A tagged value never retries with the legacy key after an auth failure.
  const key = v2
    ? deriveKey(secret, iv)
    : createHash('sha256')
        .update(resolveRequiredSigningSecret(secret), 'utf8')
        .digest();
  const decipher = createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(v2 ? bytes.subarray(4) : bytes),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface CloudEventEnvelope<T = Record<string, unknown>> {
  specversion: '1.0';
  id: string;
  source: string;
  type: string;
  subject: string;
  time: string;
  datacontenttype: 'application/json';
  data: T;
}

export function buildCloudEvent<T>(
  type: string,
  source: string,
  subject: string,
  data: T
): CloudEventEnvelope<T> {
  return {
    specversion: '1.0',
    id: randomUUID(),
    source,
    type,
    subject,
    time: new Date().toISOString(),
    datacontenttype: 'application/json',
    data,
  };
}

export function writeSseEvents(
  res: Response,
  events: { id?: string; event: string; data: unknown }[]
): void {
  if (
    events.some(
      (item) =>
        !/^[a-zA-Z0-9_.:-]+$/.test(item.event) ||
        (item.id !== undefined && !/^[a-zA-Z0-9_.:-]+$/.test(item.id))
    )
  )
    throw new Error('Invalid event name');
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  for (const [index, item] of events.entries()) {
    if (res.destroyed || res.writableEnded) return;
    res.write(`id: ${item.id ?? index + 1}\n`);
    res.write(`event: ${item.event}\n`);
    res.write(`data: ${JSON.stringify(item.data)}\n\n`);
  }
  res.end();
}

/**
 * Kahn's topological sort DAG cycle validator.
 * Returns true if the directed graph is acyclic, false if any cycle exists.
 */
export function isAcyclicDag(
  nodes: string[],
  edges: { from: string; to: string }[]
): boolean {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n, 0);
    adj.set(n, []);
  }
  for (const { from, to } of edges) {
    if (!inDegree.has(from)) {
      inDegree.set(from, 0);
      adj.set(from, []);
    }
    if (!inDegree.has(to)) {
      inDegree.set(to, 0);
      adj.set(to, []);
    }
    if (from === to) {
      return false;
    }
    adj.get(from)?.push(to);
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [node, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(node);
    }
  }
  let visited = 0;
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    visited += 1;
    for (const nxt of adj.get(cur) ?? []) {
      const nextDeg = (inDegree.get(nxt) ?? 0) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) {
        queue.push(nxt);
      }
    }
  }
  return visited === inDegree.size;
}
