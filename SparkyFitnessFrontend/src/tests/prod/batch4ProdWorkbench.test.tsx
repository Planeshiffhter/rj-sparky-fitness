import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch4ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch4ProdWorkbenchPage';
import {
  Batch4ApiError,
  createApiKeyGrant,
  deleteApiKeyGrant,
  getF16Health,
  listApiKeyGrants,
  updateApiKeyGrant,
} from '@/api/Prod/batch4ProdApi';

function mockResp(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('Batch 4 Production API & Interactive Workbench (R14-F16..R14-F20)', () => {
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
              id: 'g-1',
              sdk_target: 'typescript-v1',
              grant_name: 'Partner SDK',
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
            id: 'g-1',
            sdk_target: 'typescript-v1',
            grant_name: 'Partner SDK',
            status: 'rotated',
            version: 2,
          },
        })
      )
      .mockResolvedValueOnce(mockResp(null, 204));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    expect((await getF16Health()).status).toBe('ok');
    expect(await listApiKeyGrants()).toEqual([]);

    const created = await createApiKeyGrant(
      {
        sdk_target: 'typescript-v1',
        grant_name: 'Partner SDK',
        scopes: ['read'],
      },
      'idem-b4-1'
    );
    expect(created.id).toBe('g-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/v2/sdk-grants/grants',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'Idempotency-Key': 'idem-b4-1' }),
      })
    );

    const updated = await updateApiKeyGrant('g-1', {
      status: 'rotated',
      expected_version: 1,
    });
    expect(updated.version).toBe(2);

    await deleteApiKeyGrant('g-1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      '/api/v2/sdk-grants/grants/g-1',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' })
    );
  });

  it('throws Batch4ApiError on 409 conflict', async () => {
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        mockResp(
          { error: { code: 'VERSION_CONFLICT', message: 'Stale version' } },
          409
        )
      ) as unknown as typeof fetch;

    await expect(
      updateApiKeyGrant('g-1', { status: 'rotated', expected_version: 1 })
    ).rejects.toThrow(Batch4ApiError);
  });

  it('renders Batch 4 CRUD workbench, creates and deletes SDK grants, and surfaces 401 errors across tabs', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResp({ status: 'ok', degraded: false }))
      .mockResolvedValueOnce(mockResp({ items: [] }))
      .mockResolvedValueOnce(
        mockResp(
          {
            item: {
              id: 'g-10',
              sdk_target: 'typescript-v1',
              grant_name: 'Mobile Client Key',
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

    render(<Batch4ProdWorkbenchPage />);

    await waitFor(() => {
      expect(screen.getByTestId('batch4-health-badge').textContent).toContain(
        'Status: Healthy'
      );
    });
    expect(screen.getByText('No SDK grants issued yet.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Grant name'), {
      target: { value: 'Mobile Client Key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Issue SDK Grant' }));

    await waitFor(() => {
      expect(screen.getByText('Mobile Client Key')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('Mobile Client Key')).toBeNull();
    });

    fireEvent.click(
      screen.getByRole('tab', { name: /R14-F17: Storage Partitions/i })
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'UNAUTHORIZED (401)'
      );
    });
  });
});
