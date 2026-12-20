import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch14ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch14ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch14ProdWorkbenchPage (R14-F66..R14-F70)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, creates a Fit Wrapped reel, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F66',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/fit-wrapped-reels') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f66-item-1',
                recap_month: '2026-12',
                aspect_ratio: '9:16',
                social_share_rate_pct: 22,
                status: 'rendered',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/fit-wrapped-reels/f66-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch14ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('No Fit Wrapped reels yet.')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Render Fit Wrapped Reel' })
    );

    await waitFor(() => {
      expect(
        screen.getByText('Rendered 9:16 Fit Wrapped reel')
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/2026-12 · 9:16 · 22% share/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.getByText('Deleted Fit Wrapped reel')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F70',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch14ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 14 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch14ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 14 backend unavailable'
      );
    });
  });
});
