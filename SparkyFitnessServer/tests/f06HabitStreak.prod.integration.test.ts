import express from 'express';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import { expect, it } from 'vitest';
import { localDay, progress } from '../core/habit/f06HabitStreakRepository.js';
import { registerProdV2Routes } from '../routes/v2/registerProdV2Routes.js';
import {
  databaseSuite,
  useFeatureTenants,
  tenantA,
  tenantB,
  setCapacity,
} from './helpers/featurePostgres.js';
const base = '/api/v2/habit-streaks/streaks';
const alias =
  '/api/v2/rj_sparky_fitness/habit-streaks-adaptive-coaching/streaks';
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
it('counts distinct calendar days across DST and preserves best after a lapse', () => {
  expect(localDay('America/New_York', new Date('2026-03-09T02:00:00Z'))).toBe(
    '2026-03-08'
  );
  const days = ['2026-03-07', '2026-03-09', '2026-03-08', '2026-03-08'];
  expect(progress(days, '2026-03-10').current_streak).toBe(3);
  expect(progress(days, '2026-03-11')).toMatchObject({
    current_streak: 0,
    longest_streak: 3,
  });
});
databaseSuite('Habit check-ins', () => {
  useFeatureTenants();
  it('admits authenticated writes, fences retries and resumes only authorized snapshots', async () => {
    const app = await mount();
    const data = { habit_name: 'Walk', timezone: 'Asia/Kolkata' };
    const post = (path = base) =>
      request(app)
        .post(path)
        .set('test-session', tenantA)
        .set('Idempotency-Key', 'walk');
    await request(app).get(base).expect(401);
    await post().set('test-read-only', '1').send(data).expect(403);
    await post()
      .send({ ...data, current_streak: 99 })
      .expect(400);
    await post()
      .send({ ...data, timezone: 'Invalid/Zone' })
      .expect(400);
    const [a, b] = await Promise.all([
      post().send(data),
      post(alias).send(data),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const { id, today } = a.body.item;
    expect(b.body.item.id).toBe(id);
    await post()
      .send({ ...data, habit_name: 'Other' })
      .expect(409);
    const path = base + '/' + id;
    await request(app).get(path).set('test-session', tenantB).expect(404);
    const patch = () => request(app).patch(path).set('test-session', tenantA);
    await patch()
      .send({ expected_version: 1, check_in: '2999-01-01' })
      .expect(400);
    const undo = { expected_version: 1, check_in: today, undo: true };
    expect(
      (await patch().send(undo).expect(200)).body.item.current_streak
    ).toBe(0);
    await patch().send(undo).expect(409);
    expect(
      (await patch().send({ expected_version: 2, check_in: today }).expect(200))
        .body.item.current_streak
    ).toBe(1);
    const stream = () =>
      request(app)
        .get(path + '/stream')
        .set('test-session', tenantA);
    const snap = await stream().expect(200);
    const cursor = snap.text.match(/id: (\S+)/)[1];
    const resumed = await stream().set('last-event-id', cursor).expect(200);
    expect(resumed.text).toContain('habit.done');
    expect(resumed.text).not.toContain('habit.progress');
    await request(app).delete(path).set('test-session', tenantA).expect(200);
    await post().send(data).expect(409);
    await setCapacity('f06', 0);
    await post().send(data).expect(429);
    await setCapacity('f06', 5, tenantA, true);
    await post().send(data).expect(503);
    await setCapacity('f06', 5, tenantA, false);
    await post(alias)
      .set('Idempotency-Key', 'recovered')
      .send(data)
      .expect(201);
  });
});
