import { vi, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  getFreeExerciseDBPath,
  getFreeExerciseImagePath,
} from '../integrations/freeexercisedb/FreeExerciseDBService.js';

const localRead = vi.hoisted(() => vi.fn());
import freeExerciseDBService, {
  resetFreeExerciseDBCache,
} from '../integrations/freeexercisedb/FreeExerciseDBService.js';
import { log } from '../config/logging.js';

vi.mock('node:fs/promises', () => ({
  readFile: (...args: unknown[]) =>
    localRead(...args).then((value: { data: unknown }) =>
      JSON.stringify(value.data)
    ),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

describe('FreeExerciseDBService search', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    resetFreeExerciseDBCache();
  });

  it('matches split-term queries and prioritizes exact match sequence sorting', async () => {
    const mockExercises = [
      { name: 'Barbell Lunge' },
      { name: 'Lunge (Barbell)' },
      { name: 'Dumbbell Lunge' },
      { name: 'Barbell Walking Lunge' },
    ];

    localRead.mockResolvedValue({ data: mockExercises });

    // Search for "lunge barbe" which should split to "lunge" and "barbe" and match case insensitively.
    // Since "Barbe" matches "Barbell", we expect matches.
    // None match the exact sequence "lunge barbe", so they sort alphabetically.
    const result = (await freeExerciseDBService.searchExercises(
      'lunge barbe'
    )) as any;

    expect(result.totalCount).toBe(3); // Barbell Lunge, Lunge (Barbell), Barbell Walking Lunge
    expect(result.exercises.map((e: any) => e.name)).toEqual([
      'Barbell Lunge',
      'Barbell Walking Lunge',
      'Lunge (Barbell)',
    ]);
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('prioritizes exact matches', async () => {
    const mockExercises = [
      { name: 'Lunge (Barbell)' },
      { name: 'Barbell Lunge' },
      { name: 'Barbell Walking Lunge' },
    ];

    localRead.mockResolvedValue({ data: mockExercises });

    // Search for "barbell lunge"
    // "Barbell Lunge" contains the exact sequence "barbell lunge", so it should rank first.
    const result = (await freeExerciseDBService.searchExercises(
      'barbell lunge'
    )) as any;

    expect(result.exercises.map((e: any) => e.name)).toEqual([
      'Barbell Lunge', // Priority 0
      'Barbell Walking Lunge', // Priority 1 (alphabetical)
      'Lunge (Barbell)', // Priority 1 (alphabetical)
    ]);
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('reads the dataset once for different sequential queries', async () => {
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }, { name: 'Dumbbell Curl' }],
    });

    await freeExerciseDBService.searchExercises('lunge');
    const curlResult = await freeExerciseDBService.searchExercises('curl');

    expect(curlResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('reads the vendored dataset from disk', async () => {
    localRead.mockResolvedValue({ data: [] });
    await freeExerciseDBService.searchExercises('lunge');
    expect(localRead).toHaveBeenCalledWith(
      path.join(getFreeExerciseDBPath(), 'dist', 'exercises.json'),
      'utf8'
    );
  });

  it('shares one cold-cache read across concurrent searches', async () => {
    localRead.mockResolvedValue({
      data: [
        { name: 'Barbell Lunge' },
        { name: 'Dumbbell Curl' },
        { name: 'Cable Row' },
      ],
    });

    const results = await Promise.all([
      freeExerciseDBService.searchExercises('lunge'),
      freeExerciseDBService.searchExercises('curl'),
      freeExerciseDBService.searchExercises('row'),
      freeExerciseDBService.searchExercises('barbell'),
    ]);

    expect(results).toEqual([
      { exercises: [{ name: 'Barbell Lunge' }], totalCount: 1 },
      { exercises: [{ name: 'Dumbbell Curl' }], totalCount: 1 },
      { exercises: [{ name: 'Cable Row' }], totalCount: 1 },
      { exercises: [{ name: 'Barbell Lunge' }], totalCount: 1 },
    ]);
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed cold-start read during the retry interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockRejectedValue(new Error('filesystem unavailable'));

    const firstResult = await freeExerciseDBService.searchExercises('lunge');
    const retryResult = await freeExerciseDBService.searchExercises('curl');

    expect(firstResult).toEqual({ exercises: [], totalCount: 0 });
    expect(retryResult).toEqual({ exercises: [], totalCount: 0 });
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('retries after rejecting an invalid cold-start dataset response', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValueOnce({
      data: '<html>Proxy interstitial</html>',
    });

    const firstResult = await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(300_001);
    localRead.mockResolvedValue({
      data: [{ name: 'Dumbbell Curl' }],
    });

    const retryResult = await freeExerciseDBService.searchExercises('curl');

    expect(firstResult).toEqual({ exercises: [], totalCount: 0 });
    expect(retryResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('rejects a mixed-validity dataset and retries after the interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValueOnce({
      data: [{ name: 'Lunge' }, {}],
    });

    const firstResult = await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(300_001);
    localRead.mockResolvedValue({
      data: [{ name: 'Dumbbell Curl' }],
    });

    const retryResult = await freeExerciseDBService.searchExercises('curl');

    expect(firstResult).toEqual({ exercises: [], totalCount: 0 });
    expect(retryResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('rejects an empty dataset and retries after the interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValueOnce({ data: [] });

    const firstResult = await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(300_001);
    localRead.mockResolvedValue({
      data: [{ name: 'Dumbbell Curl' }],
    });

    const retryResult = await freeExerciseDBService.searchExercises('curl');

    expect(firstResult).toEqual({ exercises: [], totalCount: 0 });
    expect(retryResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('accepts searchable dataset entries with optional fields omitted', async () => {
    localRead.mockResolvedValue({
      data: [{ name: 'Lunge' }, { name: 'Dumbbell Curl' }],
    });

    const result = await freeExerciseDBService.searchExercises('lunge');

    expect(result).toEqual({
      exercises: [{ name: 'Lunge' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('retries a failed cold-start read after the retry interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockRejectedValueOnce(new Error('filesystem unavailable'));

    await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(300_001);
    localRead.mockResolvedValue({
      data: [{ name: 'Dumbbell Curl' }],
    });

    const retryResult = await freeExerciseDBService.searchExercises('curl');

    expect(retryResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('serves the last good dataset when a refetch fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }],
    });
    await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(3_600_001);
    localRead.mockRejectedValue(new Error('filesystem unavailable'));

    const result = await freeExerciseDBService.searchExercises('barbell');

    expect(result).toEqual({
      exercises: [{ name: 'Barbell Lunge' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);

    localRead.mockResolvedValue({
      data: [{ name: 'Dumbbell Curl' }],
    });
    vi.advanceTimersByTime(300_001);

    const refreshedResult = await freeExerciseDBService.searchExercises('curl');

    expect(refreshedResult).toEqual({
      exercises: [{ name: 'Dumbbell Curl' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(3);
  });

  it('serves the last good dataset when a refresh response is invalid', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }],
    });
    await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(3_600_001);
    localRead.mockResolvedValue({
      data: { message: 'Rate limit exceeded' },
    });

    const result = await freeExerciseDBService.searchExercises('barbell');

    expect(result).toEqual({
      exercises: [{ name: 'Barbell Lunge' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('serves stale data without refetching during the retry interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }],
    });
    await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(3_600_001);
    localRead.mockRejectedValue(new Error('filesystem unavailable'));

    await freeExerciseDBService.searchExercises('barbell');
    const retryResult = await freeExerciseDBService.searchExercises('lunge');

    expect(retryResult).toEqual({
      exercises: [{ name: 'Barbell Lunge' }],
      totalCount: 1,
    });
    expect(localRead).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(log).mock.calls.filter(([level]) => level === 'warn')
    ).toHaveLength(1);
  });

  it('serves stale data after a timeout without retrying inside the interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }],
    });
    await freeExerciseDBService.searchExercises('lunge');
    vi.advanceTimersByTime(3_600_001);
    localRead.mockRejectedValue(
      Object.assign(new Error('timeout of 15000ms exceeded'), {
        code: 'ECONNABORTED',
      })
    );

    const staleResult = await freeExerciseDBService.searchExercises('barbell');
    const retryResult = await freeExerciseDBService.searchExercises('lunge');

    expect(staleResult).toEqual({
      exercises: [{ name: 'Barbell Lunge' }],
      totalCount: 1,
    });
    expect(retryResult).toEqual(staleResult);
    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('returns the same dataset array reference for consecutive reads', async () => {
    localRead.mockResolvedValue({
      data: [{ name: 'Barbell Lunge' }],
    });

    const first = await freeExerciseDBService.getAllExercises();
    const second = await freeExerciseDBService.getAllExercises();

    expect(second).toBe(first);
    expect(localRead).toHaveBeenCalledTimes(1);
  });
});

describe('FreeExerciseDBService.getExerciseById', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFreeExerciseDBCache();
  });

  const notFound = () =>
    Object.assign(new Error('No such file'), { code: 'ENOENT' });

  it('does not ask the local dataset again for an exercise it does not have', async () => {
    localRead.mockRejectedValue(notFound());

    expect(await freeExerciseDBService.getExerciseById('hevy_1')).toBeNull();
    expect(await freeExerciseDBService.getExerciseById('hevy_1')).toBeNull();

    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('never asks the local dataset for an id that is not shaped like an exercise id', async () => {
    localRead.mockRejectedValue(notFound());

    // Reject overly long identifiers and filesystem traversal.
    for (const odd of [
      'x'.repeat(300),
      '../../../owner/repo/main/exercises/X',
    ]) {
      await expect(
        freeExerciseDBService.getExerciseById(odd)
      ).resolves.toBeNull();
    }

    expect(localRead).not.toHaveBeenCalled();
  });

  it('keeps working, without remembering more, once the missing-id cache is full', async () => {
    localRead.mockRejectedValue(notFound());

    for (let i = 0; i < 1005; i += 1) {
      await expect(
        freeExerciseDBService.getExerciseById(`missing_${i}`)
      ).resolves.toBeNull();
    }
    localRead.mockClear();

    // An id remembered before the cache filled up is still skipped.
    await freeExerciseDBService.getExerciseById('missing_0');
    expect(localRead).not.toHaveBeenCalled();
    // One past the limit is simply asked again.
    await freeExerciseDBService.getExerciseById('missing_1004');
    expect(localRead).toHaveBeenCalledTimes(1);
  });

  it('retries filesystem failures other than a missing file', async () => {
    localRead.mockRejectedValue(
      Object.assign(new Error('Permission denied'), { code: 'EACCES' })
    );

    await freeExerciseDBService.getExerciseById('Chest_Press');
    await freeExerciseDBService.getExerciseById('Chest_Press');

    expect(localRead).toHaveBeenCalledTimes(2);
  });

  it('still returns and caches an exercise it finds', async () => {
    localRead.mockResolvedValue({ data: { name: 'Air Bike' } });

    expect(await freeExerciseDBService.getExerciseById('Air_Bike')).toEqual({
      name: 'Air Bike',
    });
    await freeExerciseDBService.getExerciseById('Air_Bike');

    expect(localRead).toHaveBeenCalledTimes(1);
  });
});

describe('local exercise image paths', () => {
  it('returns a same-origin backend URL for a valid image', () => {
    expect(freeExerciseDBService.getExerciseImageUrl('Air_Bike/0.jpg')).toBe(
      '/api/freeexercisedb/images/Air_Bike/0.jpg'
    );
  });

  it('rejects traversal, encoded slashes, non-images and absolute paths', () => {
    for (const image of [
      '../schema.json',
      'Air_Bike/../../LICENSE.md',
      '/Air_Bike/0.jpg',
      'Air_Bike%2f0.jpg',
      'Air_Bike/data.json',
    ]) {
      expect(getFreeExerciseImagePath(image)).toBeNull();
      expect(() => freeExerciseDBService.getExerciseImageUrl(image)).toThrow();
    }
  });
});
