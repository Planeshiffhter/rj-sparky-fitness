import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Batch12ProdWorkbenchPage from '@/pages/ProdWorkbench/Batch12ProdWorkbenchPage';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe('Batch12ProdWorkbenchPage (R14-F56..R14-F60)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('renders healthy state, creates a CGM overlay, and deletes it', async () => {
    const fetchMock = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/healthz')) {
          return jsonResponse({
            feature: 'R14-F56',
            status: 'ok',
            degraded: false,
          });
        }
        if (
          url.includes('/api/v2/prod/cgm-biomarker-overlay') &&
          method === 'POST'
        ) {
          return jsonResponse(
            {
              item: {
                id: 'f56-item-1',
                sensor_source: 'dexcom',
                avg_glucose_mg_dl: 96.4,
                time_in_range_pct: 94,
                wellness_disclaimer: 'non_medical_wellness_only',
                status: 'correlated',
                version: 1,
              },
            },
            true,
            201
          );
        }
        if (
          url.includes('/api/v2/prod/cgm-biomarker-overlay/f56-item-1') &&
          method === 'DELETE'
        ) {
          return jsonResponse({ deleted: true });
        }
        return jsonResponse({ items: [], count: 0 });
      }
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch12ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Healthy')).toBeInTheDocument();
    });
    expect(
      screen.getByText('No CGM biomarker overlays yet.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create CGM Overlay' }));

    await waitFor(() => {
      expect(
        screen.getByText('Created E2EE CGM biomarker overlay')
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/dexcom · 96.4 mg\/dL/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(
        screen.getByText('Deleted CGM biomarker overlay')
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('displays degraded banner when any feature reports degraded fallback', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/healthz')) {
        return jsonResponse({
          feature: 'R14-F60',
          status: 'degraded',
          degraded: true,
        });
      }
      return jsonResponse({ items: [], count: 0 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch12ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByText('Status: Degraded')).toBeInTheDocument();
    });
  });

  it('renders an alert when loading fails', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        { error: { message: 'Batch 12 backend unavailable' } },
        false,
        503
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch12ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Batch 12 backend unavailable'
      );
    });
  });
});
