import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch15ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch15ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch15ProdWorkbenchPage (R14-F71..R14-F75)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, packages a sovereign bundle, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F71',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/sovereign-docker-helm') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f71-item-1',
                deployment_mode: 'helm_vpc',
                docker_pull_count: 55_000,
                air_gapped_verified: true,
                status: 'packaged',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/sovereign-docker-helm/f71-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch15ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(screen.getByText('No sovereign packs yet.')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Package Sovereign Bundle' })
    );

    await waitFor(() => {
      expect(
        screen.getByText('Packaged air-gapped sovereign Docker/Helm bundle')
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/helm_vpc · 55000 pulls/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.getByText('Deleted sovereign pack')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F75',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch15ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 15 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch15ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 15 backend unavailable'
      );
    });
  });
});
