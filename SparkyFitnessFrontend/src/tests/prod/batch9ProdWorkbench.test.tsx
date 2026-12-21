import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch9ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch9ProdWorkbenchPage';

describe('Batch9ProdWorkbenchPage (R14-F41..R14-F45)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state and supports computing an F41 Kalman TDEE estimate', async () => {
    let estimates: Array<Record<string, unknown>> = [];

    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              feature: 'R14-F41',
              status: 'ok',
              degraded: false,
            }),
          } as Response;
        }
        if (url.includes('/kalman-tdee/estimates') && init?.method === 'POST') {
          const created = {
            id: 'tdee-1',
            window_days: 14,
            observed_weight_kg: 77.5,
            estimated_tdee_kcal: 2429,
            kalman_error_kcal: 15,
            status: 'converged',
            version: 1,
          };
          estimates = [created];
          return {
            ok: true,
            status: 201,
            json: async () => ({ item: created }),
          } as Response;
        }
        if (url.includes('/kalman-tdee/estimates')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: estimates, count: estimates.length }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], count: 0 }),
        } as Response;
      }
    ) as typeof fetch;

    render(<Batch9ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeTruthy();
    });
    expect(
      screen.getByText('No Kalman TDEE estimates computed yet.')
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Compute Kalman TDEE' })
    );

    await waitFor(() => {
      expect(screen.getByText('Kalman TDEE estimate computed.')).toBeTruthy();
    });
    expect(screen.getByText(/2429 kcal/)).toBeTruthy();
  });

  it('renders degraded banner when backend signals degraded fallback', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            feature: 'R14-F41',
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

    render(<Batch9ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeTruthy();
    });
  });

  it('renders error alert when API request fails', async () => {
    global.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Batch 9 API unavailable' } }),
      } as Response;
    }) as typeof fetch;

    render(<Batch9ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Batch 9 API unavailable'
      );
    });
  });
});
