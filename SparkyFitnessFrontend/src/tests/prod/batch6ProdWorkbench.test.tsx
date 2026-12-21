import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch6ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch6ProdWorkbenchPage';

describe('Batch6ProdWorkbenchPage (R14-F26..R14-F30)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state and supports enqueuing an F26 email delivery', async () => {
    let deliveries: Array<Record<string, unknown>> = [];

    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              feature: 'R14-F26',
              status: 'ok',
              degraded: false,
            }),
          } as Response;
        }
        if (url.includes('/email-edge/deliveries') && init?.method === 'POST') {
          const created = {
            id: 'deliv-1',
            direction: 'outbound',
            mta_sts_policy: 'enforce',
            enqueue_latency_ms: 42,
            status: 'enqueued',
            version: 1,
          };
          deliveries = [created];
          return {
            ok: true,
            status: 201,
            json: async () => ({ item: created }),
          } as Response;
        }
        if (url.includes('/email-edge/deliveries')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: deliveries, count: deliveries.length }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], count: 0 }),
        } as Response;
      }
    ) as typeof fetch;

    render(<Batch6ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeTruthy();
    });
    expect(screen.getByText('No email deliveries recorded yet.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enqueue Email' }));

    await waitFor(() => {
      expect(screen.getByText('Branded email delivery enqueued.')).toBeTruthy();
    });
    expect(screen.getByText(/outbound \(enforce, 42ms/)).toBeTruthy();
  });

  it('renders degraded banner when backend signals degraded fallback', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            feature: 'R14-F26',
            status: 'ok',
            degraded: true,
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [],
          count: 0,
          degraded_fallback_used: true,
        }),
      } as Response;
    }) as typeof fetch;

    render(<Batch6ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeTruthy();
    });
  });

  it('renders error alert when API request fails', async () => {
    global.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Batch 6 API unavailable' } }),
      } as Response;
    }) as typeof fetch;

    render(<Batch6ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Batch 6 API unavailable'
      );
    });
  });
});
