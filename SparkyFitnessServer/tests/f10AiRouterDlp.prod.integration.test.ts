import { randomUUID } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it, vi, afterEach } from 'vitest';
import { registerProdV2Routes } from '../routes/v2/registerProdV2Routes.js';
import {
  redactSensitivePii,
  selectParetoModel,
} from '../ai/router/f10AiRouterDlpRepository.js';
import {
  databaseSuite,
  useFeatureTenants,
  setCapacity,
  tenantA,
  tenantB,
} from './helpers/featurePostgres.js';
import { getRawOwnerPool } from '../db/poolManager.js';
it('redacts email, SSN, phone, and API keys deterministically and selects Pareto-optimal models', () => {
  const dlp = redactSensitivePii(
    'Contact jane.doe@example.com, SSN 123-45-6789, phone 555-867-5309, key sk-1234567890abcdef1234'
  );
  expect(dlp.redactions).toBe(4);
  expect(dlp.categories).toEqual(
    expect.arrayContaining(['email', 'ssn', 'phone', 'api_key'])
  );
  expect(dlp.sanitized).not.toContain('jane.doe@example.com');
  expect(dlp.sanitized).not.toContain('123-45-6789');
  expect(dlp.sanitized).not.toContain('555-867-5309');
  expect(dlp.sanitized).not.toContain('sk-1234567890abcdef1234');

  const proChoice = selectParetoModel('reasoning', 3000, 5000);
  expect(proChoice.model).toBe('gemini-2.5-pro');
  expect(proChoice.degradedFallback).toBe(false);

  const flashChoice = selectParetoModel('coaching', 1200, 1500);
  expect(flashChoice.model).toBe('gemini-2.5-flash');
  expect(flashChoice.degradedFallback).toBe(false);

  const degradedChoice = selectParetoModel('reasoning', 100, 100);
  expect(degradedChoice.model).toBe('gemini-2.5-flash-lite');
  expect(degradedChoice.degradedFallback).toBe(true);
});

const base = '/api/v2/ai-router-dlp/traces';
const alias =
  '/api/v2/rj_sparky_fitness/r38-unified-ai-router-dlp-guardrails/traces';
async function mount() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const user = req.header('test-session');
    if (user) {
      req.authenticatedUserId = user;
      req.activeUserId = user;
      req.apiKeyReadOnly = req.header('test-read-only') === '1';
    }
    next();
  });
  await registerProdV2Routes(app);
  return app;
}
databaseSuite('R38 dispatch', () => {
  useFeatureTenants();
  afterEach(() => vi.unstubAllEnvs());
  it('bounds concurrent requests by the tenant budget, strips PII before dispatch and accounts for actual use', async () => {
    const gateway = express(),
      deliveries: string[] = [];
    gateway.use(express.json());
    const token = randomUUID();
    gateway.post('/v1/chat/completions', (req, res) => {
      if (req.header('authorization') !== 'Bearer ' + token) {
        res.sendStatus(403);
        return;
      }
      deliveries.push(JSON.stringify(req.body));
      res.json({
        model: req.body.model,
        usage: { prompt_tokens: 9, completion_tokens: 4, cost_microusd: 175 },
        choices: [{ message: { content: 'Contact reply@example.org' } }],
      });
    });
    const server = gateway.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Gateway unavailable');
      vi.stubEnv(
        'SPARKY_FITNESS_R38_URL',
        'http://127.0.0.1:' + String(address.port)
      );
      vi.stubEnv('SPARKY_FITNESS_R38_TOKEN', token);
      vi.stubEnv(
        'SPARKY_FITNESS_R38_DAILY_LIMITS',
        JSON.stringify({ [tenantA]: 200 })
      );
      const app = await mount();
      const send = (
        key: string,
        prompt = 'Email test@example.org',
        path = base
      ) =>
        request(app)
          .post(path)
          .set('test-session', tenantA)
          .set('Idempotency-Key', key)
          .send({ prompt });
      for (const [category, prompt] of [
        ['payment_card', 'Payment 4111 1111 1111 1111'],
        ['birth_date', 'DOB: 1990-07-04'],
        ['medical_record', 'MRN # AX-91233'],
        ['health_data', 'Diagnosis: private detail'],
      ]) {
        const blocked = await send(category, prompt).expect(201);
        expect(blocked.body.data.status).toBe('blocked');
        expect(blocked.body.dlp.categories).toContain(category);
        expect(JSON.stringify(blocked.body)).not.toContain(prompt);
      }
      expect(deliveries).toHaveLength(0);
      const pair = await Promise.all([
        send('one'),
        send('one', undefined, alias),
      ]);
      expect(pair.map((r: { status: number }) => r.status).sort()).toEqual([
        200, 201,
      ]);
      const trace = pair.find((r: { status: number }) => r.status === 201).body
        .data;
      expect(trace).toMatchObject({
        status: 'completed',
        metadata_json: { cost_microusd: 175 },
        answer: 'Contact [REDACTED_EMAIL]',
      });
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]).toContain('Email [REDACTED_EMAIL]');
      expect(deliveries[0]).not.toContain('test@example.org');
      expect(JSON.parse(deliveries[0]).max_cost_microusd).toBe(200);
      const url = base + '/' + trace.id;
      await send('one', 'different@example.org').expect(409);
      expect((await send('budget')).body.data.status).toBe('blocked');
      expect(deliveries).toHaveLength(1);
      await request(app).get(url).set('test-session', tenantB).expect(404);
      await request(app)
        .get(url + '/stream')
        .set('test-session', tenantB)
        .expect(404);
      const events = await request(app)
        .get(url + '/stream')
        .set('test-session', tenantA)
        .expect(200);
      const cursor = String(events.text).split('\n')[1].slice(4);
      const suffix = await request(app)
        .get(url + '/stream')
        .set('test-session', tenantA)
        .set('Last-Event-ID', cursor)
        .expect(200);
      expect(suffix.text).not.toContain('event: dlp_audit');
      expect(suffix.text).toContain('event: routing_decision');
      const review = () =>
        request(app)
          .patch(url)
          .set('test-session', tenantA)
          .send({ reviewed: true, expected_version: trace.version });
      await review().expect(200);
      await review().expect(409);
      const stored = await getRawOwnerPool().query(
        'SELECT * FROM public.r14_f10_ai_routing_traces WHERE tenant_id=$1',
        [tenantA]
      );
      expect(JSON.stringify(stored.rows)).not.toMatch(/example\.org/);
      await request(app).delete(url).set('test-session', tenantA).expect(200);
      await send('one').expect(409);
      expect((await send('after-delete')).body.data.status).toBe('blocked');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
  it('denies spoofing, read-only writes, unsafe prompts and malformed data, then recovers from admission failure without dispatch', async () => {
    const app = await mount();
    vi.stubEnv('SPARKY_FITNESS_R38_URL', '');
    await request(app).get(base).expect(401);
    await request(app).get(base).set('x-actor-roles', 'owner').expect(401);
    const post = () => request(app).post(base).set('test-session', tenantA);
    await post()
      .set('x-tenant-id', tenantB)
      .send({ prompt: 'test' })
      .expect(403);
    await post()
      .set('test-read-only', '1')
      .send({ prompt: 'test' })
      .expect(403);
    await post().send({ prompt: ' ' }).expect(400);
    await post()
      .send({ prompt: 'test', metadata: { raw: 'secret' } })
      .expect(400);
    expect(
      (await post().send({ prompt: 'secret=private' })).body.data.status
    ).toBe('blocked');
    const degraded = await post().send({ prompt: 'test' }).expect(201);
    expect(degraded.body.data).toMatchObject({
      status: 'degraded',
      selected_model: 'none',
    });
    await request(app)
      .patch(base + '/' + degraded.body.data.id)
      .set('test-session', tenantA)
      .send({ status: 'completed', expected_version: 1 })
      .expect(400);
    await setCapacity('f10', 0);
    await post().send({ prompt: 'test' }).expect(429);
    await setCapacity('f10', 3, tenantA, true);
    expect(
      (await post().send({ prompt: 'test' })).body.data.degraded_fallback
    ).toBe(true);
  });
});
