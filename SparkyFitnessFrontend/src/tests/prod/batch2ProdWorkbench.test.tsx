import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch2ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch2ProdWorkbenchPage';
import {
  Batch2ApiError,
  createHabitStreak,
  deleteHabitStreak,
  getF06Health,
  listHabitStreaks,
  updateHabitStreak,
} from '@/api/Prod/batch2ProdApi';

function mockResp(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('Batch 2 Production API & Interactive Workbench (R14-F06..R14-F10)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends authenticated fetch CRUD requests with credentials and Idempotency-Key', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResp({ status: 'ok', degraded: false }))
      .mockResolvedValueOnce(mockResp({ items: [] }))
      .mockResolvedValueOnce(
        mockResp(
          {
            item: {
              id: 's-1',
              habit_name: 'Morning Stretch',
              current_streak: 5,
              rrf_score: 12.5,
              status: 'active',
              version: 1,
            },
          },
          201
        )
      )
      .mockResolvedValueOnce(
        mockResp({
          item: {
            id: 's-1',
            habit_name: 'Morning Stretch',
            current_streak: 6,
            rrf_score: 14.0,
            status: 'active',
            version: 2,
          },
        })
      )
      .mockResolvedValueOnce(mockResp(null, 204));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect((await getF06Health()).status).toBe('ok');
    expect(await listHabitStreaks()).toEqual([]);

    const created = await createHabitStreak(
      { habit_name: 'Morning Stretch', timezone: 'UTC' },
      'idem-b2-1'
    );
    expect(created.id).toBe('s-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/v2/habit-streaks/streaks',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem-b2-1' }),
      })
    );

    const updated = await updateHabitStreak('s-1', {
      check_in: '2026-11-02',
      expected_version: 1,
    });
    expect(updated.version).toBe(2);

    await deleteHabitStreak('s-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      '/api/v2/habit-streaks/streaks/s-1',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' })
    );
  });

  it('throws Batch2ApiError on 409 conflict', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        mockResp(
          { error: { code: 'VERSION_CONFLICT', message: 'Stale version' } },
          409
        )
      ) as unknown as typeof fetch;

    await expect(
      updateHabitStreak('s-1', { check_in: '2026-11-03', expected_version: 1 })
    ).rejects.toThrow(Batch2ApiError);
  });

  it('renders Batch 2 CRUD workbench, creates and deletes habit streaks, and surfaces 401 errors across tabs', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResp({ status: 'ok', degraded: false }))
      .mockResolvedValueOnce(mockResp({ items: [] }))
      .mockResolvedValueOnce(
        mockResp(
          {
            item: {
              id: 's-10',
              today: '2026-11-01',
              days: ['2026-11-01'],
              timezone: 'UTC',
              longest_streak: 1,
              coaching_prompt: 'Keep going',
              habit_name: '10k Steps',
              current_streak: 1,
              rrf_score: 8.2,
              status: 'active',
              version: 1,
            },
          },
          201
        )
      )
      .mockResolvedValueOnce(
        mockResp({
          item: {
            id: 's-10',
            today: '2026-11-01',
            days: [],
            timezone: 'UTC',
            longest_streak: 0,
            coaching_prompt: 'Restart',
            habit_name: '10k Steps',
            current_streak: 0,
            status: 'active',
            version: 2,
          },
        })
      )
      .mockResolvedValueOnce(mockResp(null, 204))
      .mockResolvedValueOnce(mockResp({ status: 'degraded', degraded: true }))
      .mockResolvedValueOnce(
        mockResp(
          { error: { code: 'UNAUTHORIZED', message: 'Login required' } },
          401
        )
      );

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch2ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByTestId('batch2-health-badge').textContent).toContain(
        'Status: Healthy'
      );
    });
    expect(screen.getByText('No habit streaks recorded yet.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Habit name'), {
      target: { value: '10k Steps' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Habit Streak' }));

    await waitFor(() => {
      expect(screen.getByText('10k Steps')).toBeTruthy();
    });

    expect(screen.getByText('Keep going')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo today' }));
    expect(
      await screen.findByRole('button', { name: 'Check in today' })
    ).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({
      expected_version: 1,
      check_in: '2026-11-01',
      undo: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('10k Steps')).toBeNull();
    });

    fireEvent.click(
      screen.getByRole('tab', { name: /R14-F07: Offline Workouts/i })
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'UNAUTHORIZED (401)'
      );
    });
  });
});
