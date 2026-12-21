import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch10ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch10ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch10ProdWorkbenchPage (R14-F46..R14-F50)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, creates a grocery meal plan, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F46',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/grocery-meal-planner/plans') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f46-item-1',
                plan_title: 'Lean High-Protein Week',
                weekly_budget_cents: 8000,
                estimated_cost_cents: 7150,
                target_protein_g: 165,
                status: 'optimized',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/grocery-meal-planner/plans/f46-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch10ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('No grocery meal plans yet.')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Create Grocery Plan' })
    );

    await waitFor(() => {
      expect(
        screen.getByText('Created smart grocery meal plan')
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Lean High-Protein Week/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(
        screen.getByText('Deleted smart grocery meal plan')
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F50',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch10ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 10 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch10ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 10 backend unavailable'
      );
    });
  });
});
