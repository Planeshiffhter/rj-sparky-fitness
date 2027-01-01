import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch8ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch8ProdWorkbenchPage';

describe('Batch8ProdWorkbenchPage (R14-F36..R14-F40)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state and supports registering an F36 regional shard', async () => {
    let shards: Array<Record<string, unknown>> = [];

    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              feature: 'R14-F36',
              status: 'ok',
              degraded: false,
            }),
          } as Response;
        }
        if (url.includes('/multi-region/shards') && init?.method === 'POST') {
          const created = {
            id: 'shard-1',
            home_region: 'eu-central-1',
            geo_dns_target: 'eu-central.sparkyfitness.dev',
            edge_ttfb_ms: 38,
            replication_lag_ms: 15,
            status: 'active',
            version: 1,
          };
          shards = [created];
          return {
            ok: true,
            status: 201,
            json: async () => ({ item: created }),
          } as Response;
        }
        if (url.includes('/multi-region/shards')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: shards, count: shards.length }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], count: 0 }),
        } as Response;
      }
    ) as typeof fetch;

    render(<Batch8ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeTruthy();
    });
    expect(screen.getByText('No regional shards registered yet.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Register Shard' }));

    await waitFor(() => {
      expect(screen.getByText('Regional shard registered.')).toBeTruthy();
    });
    expect(screen.getByText(/eu-central\.sparkyfitness\.dev/)).toBeTruthy();
  });

  it('renders degraded banner when backend signals degraded fallback', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            feature: 'R14-F36',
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

    render(<Batch8ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeTruthy();
    });
  });

  it('renders error alert when API request fails', async () => {
    global.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Batch 8 API unavailable' } }),
      } as Response;
    }) as typeof fetch;

    render(<Batch8ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Batch 8 API unavailable'
      );
    });
  });
});
