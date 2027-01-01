import { describe, expect, it, vi } from 'vitest';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { getFoodDeletionImpact } from '../models/food.js';
import { getExerciseDeletionImpact } from '../models/exercise.js';
import {
  getExerciseEntryHistory,
  getExerciseEntriesByDateV2,
} from '../services/exerciseEntryHistoryService.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// pg 9 will reject a second statement while the connection is busy. Hold
// each query open across a microtask to expose accidental concurrent calls.
function connection(failAt?: number) {
  let busy = false;
  let calls = 0;
  return {
    query: vi.fn(async (sql: string) => {
      if (busy) throw new Error('Concurrent query on one connection');
      busy = true;
      try {
        await Promise.resolve();
        if (++calls === failAt) throw new Error('Query failed');
        if (/SELECT COUNT/i.test(sql)) return { rows: [{ count: 0 }] };
        return { rows: [] };
      } finally {
        busy = false;
      }
    }),
    release: vi.fn(() => expect(busy).toBe(false)),
  };
}

describe('PostgreSQL connection ownership', () => {
  for (const [name, impact] of [
    ['exercise', getExerciseDeletionImpact],
    ['food', getFoodDeletionImpact],
  ] as const) {
    it(
      'finishes each ' +
        name +
        ' lookup before reusing or releasing either role',
      async () => {
        const app = connection();
        const system = connection();
        vi.mocked(getClient).mockResolvedValueOnce(app);
        vi.mocked(getSystemClient).mockResolvedValueOnce(system);
        const result = await impact('record', 'actor');
        expect(result.currentUserReferences).toBe(0);
        expect(result.otherUserReferences).toBe(0);
        expect(app.release).toHaveBeenCalledOnce();
        expect(system.release).toHaveBeenCalledOnce();
      }
    );
    it(
      'stops ' + name + ' queries and releases both roles after an error',
      async () => {
        const app = connection(2);
        const system = connection();
        vi.mocked(getClient).mockResolvedValueOnce(app);
        vi.mocked(getSystemClient).mockResolvedValueOnce(system);
        await expect(impact('record', 'actor')).rejects.toThrow('Query failed');
        expect(app.query).toHaveBeenCalledTimes(2);
        expect(app.release).toHaveBeenCalledOnce();
        expect(system.release).toHaveBeenCalledOnce();
      }
    );
  }

  it('reads empty history and date views without overlapping statements', async () => {
    const app = connection();
    vi.mocked(getClient).mockResolvedValueOnce(app).mockResolvedValueOnce(app);
    const page = await getExerciseEntryHistory('actor', 1, 10);
    expect(page.sessions).toEqual([]);
    expect(page.pagination.totalCount).toBe(0);
    expect(await getExerciseEntriesByDateV2('actor', '2026-12-21')).toEqual([]);
    expect(app.release).toHaveBeenCalledTimes(2);
  });
});
