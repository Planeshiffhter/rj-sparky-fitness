import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
// @ts-expect-error TS(7016): supertest has no installed declaration file.
import request from 'supertest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assetRoutes from '../routes/freeExerciseDBAssetRoutes.js';
import freeExerciseDBService, {
  resetFreeExerciseDBCache,
} from '../integrations/freeexercisedb/FreeExerciseDBService.js';

let datasetRoot: string;
const app = express();
app.use('/api/freeexercisedb', assetRoutes);
const schema = { properties: { equipment: { enum: ['barbell', null] } } };
const exercise = {
  name: 'Air Bike',
  id: 'Air_Bike',
  images: ['Air_Bike/0.jpg'],
};
const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

beforeAll(async () => {
  datasetRoot = await mkdtemp(path.join(os.tmpdir(), 'local-exercise-db-'));
  await mkdir(path.join(datasetRoot, 'exercises', 'Air_Bike'), {
    recursive: true,
  });
  await mkdir(path.join(datasetRoot, 'dist'));
  await writeFile(
    path.join(datasetRoot, 'schema.json'),
    JSON.stringify(schema)
  );
  await writeFile(
    path.join(datasetRoot, 'dist', 'exercises.json'),
    JSON.stringify([exercise])
  );
  await writeFile(
    path.join(datasetRoot, 'exercises', 'Air_Bike.json'),
    JSON.stringify(exercise)
  );
  await writeFile(
    path.join(datasetRoot, 'exercises', 'Air_Bike', '0.jpg'),
    image
  );
  vi.stubEnv('FREE_EXERCISE_DB_PATH', datasetRoot);
  resetFreeExerciseDBCache();
});

afterAll(async () => {
  resetFreeExerciseDBCache();
  vi.unstubAllEnvs();
  await rm(datasetRoot, { recursive: true, force: true });
});

describe('local exercise dataset', () => {
  it('reads and searches exercises from the configured directory', async () => {
    expect(await freeExerciseDBService.getExerciseById('Air_Bike')).toEqual(
      exercise
    );
    expect(await freeExerciseDBService.searchExercises('bike')).toEqual({
      exercises: [exercise],
      totalCount: 1,
    });
  });

  it('serves the schema locally', async () => {
    const response = await request(app)
      .get('/api/freeexercisedb/schema.json')
      .expect(200);
    expect(response.body).toEqual(schema);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('serves the exact image bytes through the URL emitted by the service', async () => {
    const response = await request(app)
      .get(freeExerciseDBService.getExerciseImageUrl('Air_Bike/0.jpg'))
      .expect(200);
    expect(response.body).toEqual(image);
    expect(response.headers['content-type']).toMatch(/^image\/jpeg/);
  });

  it('returns 404 for absent images', async () => {
    await request(app)
      .get('/api/freeexercisedb/images/Air_Bike/1.jpg')
      .expect(404);
  });

  it('rejects encoded traversal and non-image files', async () => {
    await request(app)
      .get('/api/freeexercisedb/images/..%2f..%2f/schema.json')
      .expect(400);
    await request(app)
      .get('/api/freeexercisedb/images/Air_Bike/data.json')
      .expect(400);
  });
});
