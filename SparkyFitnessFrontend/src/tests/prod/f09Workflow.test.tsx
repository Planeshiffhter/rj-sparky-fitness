import { WorkbenchFeatures } from '@/hooks/Prod/useInstalledTabs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch2ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch2ProdWorkbenchPage';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function response(payload: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
it('Policy workflow sends the registered API contract', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(<Batch2ProdWorkbenchPage />);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));

  requests
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(screen.getByRole('tab', { name: /R14-F09/i }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(4));
  const policy = {
    id: 'p1',
    object_type: 'workout_plan',
    object_id: 'p10',
    subject_id: 'coach',
    relation: 'read',
    effect: 'allow',
    status: 'active',
    version: 1,
  };
  requests
    .mockResolvedValueOnce(response({ policy }, 201))
    .mockResolvedValueOnce(response({ allowed: true }))
    .mockResolvedValueOnce(
      response({ policy: { ...policy, status: 'inactive', version: 2 } })
    );
  fireEvent.change(screen.getByLabelText('Object ID'), {
    target: { value: 'p10' },
  });
  fireEvent.change(screen.getByLabelText('Subject ID'), {
    target: { value: 'coach' },
  });
  fireEvent.click(screen.getByText('Add ReBAC Tuple'));
  fireEvent.click(await screen.findByText('Check access'));
  expect(await screen.findByText('Access allowed')).toBeTruthy();
  fireEvent.click(screen.getByText('Revoke'));
  await waitFor(() => expect(screen.queryByText('Revoke')).toBeNull());
  expect(JSON.parse(requests.mock.calls[6][1].body)).toEqual({
    status: 'inactive',
    expected_version: 1,
  });
});

it('loads only its installed tab on a partial deployment', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f09']}>
      <Batch2ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(
    screen.getByRole('tab', { name: /R14-F09/i }).getAttribute('aria-selected')
  ).toBe('true');
  expect(requests.mock.calls[0][0]).toBe('/api/v2/rebac-isolation/healthz');
});
