import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch16ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch16ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch16ProdWorkbenchPage (R14-F76..R14-F80)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, provisions a white-label gym, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F76',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/whitelabel-gym-studio') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f76-item-1',
                gym_brand_name: 'Apex Barbell Club',
                custom_domain: 'app.apexbarbell.fit',
                active_white_label_gyms_count: 340,
                status: 'active',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/whitelabel-gym-studio/f76-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch16ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(
      screen.getByText('No white-label gym tenants yet.')
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Provision White-Label Gym' })
    );

    await waitFor(() => {
      expect(
        screen.getByText('Provisioned white-label gym tenant')
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Apex Barbell Club · app.apexbarbell.fit/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(
        screen.getByText('Deleted white-label gym tenant')
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F80',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch16ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 16 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch16ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 16 backend unavailable'
      );
    });
  });
});
