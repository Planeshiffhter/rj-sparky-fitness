import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch13ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch13ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch13ProdWorkbenchPage (R14-F61..R14-F65)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, creates a client PDF pack, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F61',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/client-progress-pdf-packs') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f61-item-1',
                client_label: 'Jordan Lee',
                template_id: 'r01_deterministic_v1',
                coach_weekly_use_pct: 94,
                white_label_brand: 'peak_pt_studio',
                status: 'rendered',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/client-progress-pdf-packs/f61-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch13ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(
      screen.getByText('No client progress PDF packs yet.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create PDF Pack' }));

    await waitFor(() => {
      expect(
        screen.getByText('Created branded client progress PDF pack')
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Jordan Lee · peak_pt_studio/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(
        screen.getByText('Deleted client progress PDF pack')
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F65',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch13ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 13 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch13ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 13 backend unavailable'
      );
    });
  });
});
