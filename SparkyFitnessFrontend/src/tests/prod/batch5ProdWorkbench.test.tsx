import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch5ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch5ProdWorkbenchPage';

describe('Batch5ProdWorkbenchPage (R14-F21..R14-F25)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state and supports creating an F21 edge caching benchmark', async () => {
    let benchmarks: Array<Record<string, unknown>> = [];

    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              feature: 'R14-F21',
              status: 'ok',
              degraded: false,
            }),
          } as Response;
        }
        if (
          url.includes('/edge-caching/benchmarks') &&
          init?.method === 'POST'
        ) {
          const created = {
            id: 'bench-1',
            route_key: '/api/exercises/run-programs',
            singleflight_key: 'sf:run-programs:v1',
            baseline_p95_ms: 200,
            observed_p95_ms: 90,
            cache_ttl_sec: 60,
            status: 'optimal',
            version: 1,
          };
          benchmarks = [created];
          return {
            ok: true,
            status: 201,
            json: async () => ({ item: created }),
          } as Response;
        }
        if (url.includes('/edge-caching/benchmarks')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: benchmarks, count: benchmarks.length }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], count: 0 }),
        } as Response;
      }
    ) as typeof fetch;

    render(<Batch5ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeTruthy();
    });
    expect(
      screen.getByText('No edge caching benchmarks recorded yet.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Record Benchmark' }));

    await waitFor(() => {
      expect(screen.getByText('Edge caching benchmark recorded.')).toBeTruthy();
    });
    expect(screen.getByText(/\/api\/exercises\/run-programs/)).toBeTruthy();
  });

  it('renders degraded banner when backend signals degraded fallback', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            feature: 'R14-F21',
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

    render(<Batch5ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeTruthy();
    });
  });

  it('renders error alert when API request fails', async () => {
    global.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Batch 5 API unavailable' } }),
      } as Response;
    }) as typeof fetch;

    render(<Batch5ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Batch 5 API unavailable'
      );
    });
  });
});
