import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch7ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch7ProdWorkbenchPage';

describe('Batch7ProdWorkbenchPage (R14-F31..R14-F35)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state and supports reconciling an F31 sovereign release', async () => {
    let releases: Array<Record<string, unknown>> = [];

    global.fetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/healthz')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              feature: 'R14-F31',
              status: 'ok',
              degraded: false,
            }),
          } as Response;
        }
        if (
          url.includes('/sovereign-deploy/releases') &&
          init?.method === 'POST'
        ) {
          const created = {
            id: 'rel-1',
            release_tag: 'v2.4.0-sovereign',
            helm_chart_version: '2.4.0',
            cold_boot_sec: 48,
            airgapped_verified: true,
            status: 'reconciled',
            version: 1,
          };
          releases = [created];
          return {
            ok: true,
            status: 201,
            json: async () => ({ item: created }),
          } as Response;
        }
        if (url.includes('/sovereign-deploy/releases')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: releases, count: releases.length }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [], count: 0 }),
        } as Response;
      }
    ) as typeof fetch;

    render(<Batch7ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeTruthy();
    });
    expect(
      screen.getByText('No sovereign releases reconciled yet.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reconcile Release' }));

    await waitFor(() => {
      expect(screen.getByText('Sovereign release reconciled.')).toBeTruthy();
    });
    expect(screen.getByText(/v2\.4\.0-sovereign/)).toBeTruthy();
  });

  it('renders degraded banner when backend signals degraded fallback', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            feature: 'R14-F31',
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

    render(<Batch7ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeTruthy();
    });
  });

  it('renders error alert when API request fails', async () => {
    global.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Batch 7 API unavailable' } }),
      } as Response;
    }) as typeof fetch;

    render(<Batch7ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Batch 7 API unavailable'
      );
    });
  });
});
