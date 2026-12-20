import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch3ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch3ProdWorkbenchPage';
import {
  Batch3ApiError,
  createTelemetryWindow,
  deleteTelemetryWindow,
  getF11Health,
  listTelemetryWindows,
  updateTelemetryWindow,
} from '@/api/Prod/batch3ProdApi';

function mockResp(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('Batch 3 Production API & Interactive Workbench (R14-F11..R14-F15)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends authenticated fetch CRUD requests with credentials and Idempotency-Key', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResp({ status: 'ok', degraded: false }))
      .mockResolvedValueOnce(mockResp({ items: [] }))
      .mockResolvedValueOnce(
        mockResp(
          {
            item: {
              id: 'w-1',
              service_name: 'sparky-api',
              request_count: 100,
              error_count: 0,
              anomaly_detected: false,
              status: 'active',
              version: 1,
            },
          },
          201
        )
      )
      .mockResolvedValueOnce(
        mockResp({
          item: {
            id: 'w-1',
            service_name: 'sparky-api',
            request_count: 100,
            error_count: 0,
            anomaly_detected: false,
            status: 'closed',
            version: 2,
          },
        })
      )
      .mockResolvedValueOnce(mockResp(null, 204));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect((await getF11Health()).status).toBe('ok');
    expect(await listTelemetryWindows()).toEqual([]);

    const created = await createTelemetryWindow(
      {
        service_name: 'sparky-api',
        window_start: '2026-12-19T00:00:00Z',
        window_end: '2026-12-19T00:05:00Z',
        request_count: 100,
        error_count: 0,
        p95_latency_ms: 42,
      },
      'idem-b3-1'
    );
    expect(created.id).toBe('w-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/v2/telemetry-slo/windows',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem-b3-1' }),
      })
    );

    const updated = await updateTelemetryWindow('w-1', {
      status: 'closed',
      expected_version: 1,
    });
    expect(updated.version).toBe(2);

    await deleteTelemetryWindow('w-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      '/api/v2/telemetry-slo/windows/w-1',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' })
    );
  });

  it('throws Batch3ApiError on 409 conflict', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        mockResp(
          { error: { code: 'VERSION_CONFLICT', message: 'Stale version' } },
          409
        )
      ) as unknown as typeof fetch;

    await expect(
      updateTelemetryWindow('w-1', { status: 'closed', expected_version: 1 })
    ).rejects.toThrow(Batch3ApiError);
  });

  it('renders Batch 3 CRUD workbench, creates and deletes telemetry windows, and surfaces 401 errors across tabs', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResp({ status: 'ok', degraded: false }))
      .mockResolvedValueOnce(mockResp({ items: [] }))
      .mockResolvedValueOnce(
        mockResp(
          {
            item: {
              id: 'w-10',
              service_name: 'worker-pool',
              request_count: 100,
              error_count: 0,
              anomaly_detected: false,
              status: 'active',
              version: 1,
            },
          },
          201
        )
      )
      .mockResolvedValueOnce(mockResp(null, 204))
      .mockResolvedValueOnce(mockResp({ status: 'degraded', degraded: true }))
      .mockResolvedValueOnce(
        mockResp(
          { error: { code: 'UNAUTHORIZED', message: 'Login required' } },
          401
        )
      );

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<Batch3ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByTestId('batch3-health-badge').textContent).toContain(
        'Status: Healthy'
      );
    });
    expect(screen.getByText('No telemetry windows recorded yet.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Service name'), {
      target: { value: 'worker-pool' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add SLO Window' }));

    await waitFor(() => {
      expect(screen.getByText('worker-pool')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('worker-pool')).toBeNull();
    });

    fireEvent.click(
      screen.getByRole('tab', { name: /R14-F12: MCP Contract/i })
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'UNAUTHORIZED (401)'
      );
    });
  });
});
