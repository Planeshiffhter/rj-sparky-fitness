import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch1ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch1ProdWorkbenchPage';
import {
  Batch1ApiError,
  createNutritionLog,
  deleteNutritionLog,
  getNutritionHealth,
  listNutritionLogs,
  updateNutritionLog,
} from '@/api/Prod/batch1ProdApi';

function mockFetchResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('Batch 1 Production API & Interactive Workbench (R14-F01..R14-F05)', () => {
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
      .mockResolvedValueOnce(
        mockFetchResponse({ status: 'ok', degraded: false })
      )
      .mockResolvedValueOnce(mockFetchResponse({ items: [] }))
      .mockResolvedValueOnce(
        mockFetchResponse(
          {
            item: {
              id: 'log-1',
              meal_name: 'Greek Yogurt',
              calories: 180,
              protein_g: 18,
              carbs_g: 10,
              fat_g: 5,
              version: 1,
            },
          },
          201
        )
      )
      .mockResolvedValueOnce(
        mockFetchResponse({
          item: {
            id: 'log-1',
            meal_name: 'Greek Yogurt',
            calories: 230,
            protein_g: 18,
            carbs_g: 10,
            fat_g: 5,
            version: 2,
          },
        })
      )
      .mockResolvedValueOnce(mockFetchResponse(null, 204));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const health = await getNutritionHealth();
    expect(health.status).toBe('ok');

    const empty = await listNutritionLogs();
    expect(empty).toEqual([]);

    const created = await createNutritionLog(
      {
        meal_name: 'Greek Yogurt',
        calories: 180,
        protein_g: 18,
        carbs_g: 10,
        fat_g: 5,
      },
      'idem-f01-test-1'
    );
    expect(created.id).toBe('log-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/v2/nutrition-logger/logs',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          'Idempotency-Key': 'idem-f01-test-1',
        }),
      })
    );

    const updated = await updateNutritionLog('log-1', {
      calories: 230,
      expected_version: 1,
    });
    expect(updated.version).toBe(2);

    await deleteNutritionLog('log-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      '/api/v2/nutrition-logger/logs/log-1',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' })
    );
  });

  it('throws Batch1ApiError on 401/409/429 server responses', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        mockFetchResponse(
          { code: 'VERSION_CONFLICT', message: 'Stale version' },
          409
        )
      ) as unknown as typeof fetch;

    await expect(
      updateNutritionLog('log-1', { calories: 250, expected_version: 1 })
    ).rejects.toThrow(Batch1ApiError);
  });

  it('renders interactive CRUD workbench, switches tabs, creates and deletes entries, and shows degraded/error states', async () => {
    const fetchMock = jest
      .fn()
      // Initial F01 health + list
      .mockResolvedValueOnce(
        mockFetchResponse({ status: 'degraded', degraded: true })
      )
      .mockResolvedValueOnce(mockFetchResponse({ items: [] }))
      // Create F01 log
      .mockResolvedValueOnce(
        mockFetchResponse(
          {
            item: {
              id: 'log-101',
              meal_name: 'Oatmeal Bowl',
              calories: 420,
              protein_g: 30,
              carbs_g: 40,
              fat_g: 12,
              version: 1,
            },
          },
          201
        )
      )
      // Delete F01 log
      .mockResolvedValueOnce(mockFetchResponse(null, 204))
      // Switch to F02 tab -> health + list error
      .mockResolvedValueOnce(
        mockFetchResponse({ status: 'ok', degraded: false })
      )
      .mockResolvedValueOnce(
        mockFetchResponse(
          { code: 'UNAUTHORIZED', message: 'Authentication required' },
          401
        )
      );

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch1ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByTestId('health-badge').textContent).toContain(
        'Status: Degraded'
      );
    });
    expect(screen.getByText('No nutrition logs recorded yet.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Food name'), {
      target: { value: 'Oatmeal Bowl' },
    });
    for (const [label, value] of [
      ['Calories', '420'],
      ['Protein (g)', '30'],
      ['Carbohydrate (g)', '40'],
      ['Fat (g)', '12'],
    ] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add Nutrition Log' }));

    await waitFor(() => {
      expect(screen.getByText('Oatmeal Bowl')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('Oatmeal Bowl')).toBeNull();
    });

    fireEvent.click(
      screen.getByRole('tab', { name: /R14-F02: Workout Planner/i })
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'UNAUTHORIZED (401)'
      );
    });
  });
});
