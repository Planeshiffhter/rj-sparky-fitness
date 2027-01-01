import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch1ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch1ProdWorkbenchPage';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function response(payload: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
it('Wearable workflow sends the registered API contract', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(<Batch1ProdWorkbenchPage />);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));

  requests
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(screen.getByRole('tab', { name: /R14-F03/i }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(4));

  requests
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(
      response({
        jobs: [
          {
            id: 'job-1',
            provider: 'garmin',
            device_id: 'wristband',
            sync_cursor: '123',
            webhook_verified: true,
            records_ingested: 3,
            status: 'completed',
            version: 1,
          },
        ],
      })
    );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh sync history' }));
  expect(await screen.findByText(/wristband/)).toBeTruthy();
  expect(requests.mock.calls[5][0]).toBe('/api/v2/wearable-sync/jobs');
  fireEvent.change(screen.getByLabelText('Wearable provider'), {
    target: { value: 'oura' },
  });
  expect(screen.queryByText(/wristband/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Wearable provider'), {
    target: { value: 'garmin' },
  });
  requests.mockResolvedValueOnce(response({}, 204));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByText(/wristband/)).toBeNull());
  expect(requests.mock.calls[6][1].method).toBe('DELETE');
});
