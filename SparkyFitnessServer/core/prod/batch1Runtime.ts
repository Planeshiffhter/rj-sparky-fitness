import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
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
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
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

export function encryptAes256Gcm(
  plaintext: string,
  secret: string
): { ciphertext: string; iv: string; authTag: string } {
  const key = createHash('sha256').update(secret, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptAes256Gcm(
  bundle: { ciphertext: string; iv: string; authTag: string },
  secret: string
): string {
  const key = createHash('sha256').update(secret, 'utf8').digest();
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(bundle.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(bundle.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(bundle.ciphertext, 'base64')),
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
  events: { event: string; data: unknown }[]
): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  for (const item of events) {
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
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur) {
      break;
    }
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

/**
 * Per-tenant isolated resilience controller:
 * - Per-tenant degraded-mode set (never a global singleton boolean)
 * - Per-tenant sliding-window circuit breaker (5 failures / 30s)
 * - Per-tenant adaptive token-bucket rate limiter (returns 429 when exhausted)
 */
export class TenantResilienceController {
  private readonly degradedTenants = new Set<string>();
  private readonly failuresByTenant = new Map<string, number[]>();
  private readonly bucketsByTenant = new Map<
    string,
    { tokens: number; lastRefillMs: number }
  >();
  private readonly maxTokens: number;
  private readonly refillPerSec: number;
  private readonly failureThreshold: number;
  private readonly windowMs: number;

  public constructor(opts?: {
    maxTokens?: number;
    refillPerSec?: number;
    failureThreshold?: number;
    windowMs?: number;
  }) {
    this.maxTokens = opts?.maxTokens ?? 30;
    this.refillPerSec = opts?.refillPerSec ?? 10;
    this.failureThreshold = opts?.failureThreshold ?? 5;
    this.windowMs = opts?.windowMs ?? 30_000;
  }

  public setTenantDegraded(tenantId: string, degraded: boolean): void {
    if (degraded) {
      this.degradedTenants.add(tenantId);
    } else {
      this.degradedTenants.delete(tenantId);
    }
  }

  public isTenantDegraded(tenantId: string): boolean {
    return this.degradedTenants.has(tenantId);
  }

  public recordFailure(tenantId: string, nowMs: number = Date.now()): boolean {
    const existing = (this.failuresByTenant.get(tenantId) ?? []).filter(
      (ts) => nowMs - ts <= this.windowMs
    );
    existing.push(nowMs);
    this.failuresByTenant.set(tenantId, existing);
    const isOpen = existing.length >= this.failureThreshold;
    if (isOpen) {
      this.degradedTenants.add(tenantId);
    }
    return isOpen;
  }

  public isCircuitOpen(tenantId: string, nowMs: number = Date.now()): boolean {
    const existing = (this.failuresByTenant.get(tenantId) ?? []).filter(
      (ts) => nowMs - ts <= this.windowMs
    );
    this.failuresByTenant.set(tenantId, existing);
    return existing.length >= this.failureThreshold;
  }

  public consumeRateToken(
    tenantId: string,
    cost = 1,
    nowMs: number = Date.now()
  ): boolean {
    const bucket = this.bucketsByTenant.get(tenantId) ?? {
      tokens: this.maxTokens,
      lastRefillMs: nowMs,
    };
    const elapsedSec = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
    const refilled = Math.min(
      this.maxTokens,
      bucket.tokens + elapsedSec * this.refillPerSec
    );
    if (refilled < cost) {
      this.bucketsByTenant.set(tenantId, {
        tokens: refilled,
        lastRefillMs: nowMs,
      });
      return false;
    }
    this.bucketsByTenant.set(tenantId, {
      tokens: refilled - cost,
      lastRefillMs: nowMs,
    });
    return true;
  }
}
