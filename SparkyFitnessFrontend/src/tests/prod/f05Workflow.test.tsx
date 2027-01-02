import { WorkbenchFeatures } from '@/hooks/Prod/useInstalledTabs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch1ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch1ProdWorkbenchPage';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function response(payload: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
it('Coach portals workflow sends the registered API contract', async () => {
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
  fireEvent.click(screen.getByRole('tab', { name: /R14-F05/i }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(4));

  const portal = {
    id: 'p1',
    portal_name: 'Training',
    status: 'active',
    version: 1,
    scopes: ['workouts:read', 'nutrition:read'],
  };
  requests.mockResolvedValueOnce(response({ portal }, 201));
  fireEvent.change(screen.getByLabelText('Portal name'), {
    target: { value: 'Training' },
  });
  fireEvent.change(screen.getByLabelText('Client email'), {
    target: { value: 'client@example.com' },
  });
  fireEvent.change(screen.getByLabelText('Coach notes'), {
    target: { value: 'Squats' },
  });
  fireEvent.click(screen.getByLabelText('nutrition:read'));
  fireEvent.click(screen.getByRole('button', { name: 'Create Portal' }));
  const pause = await screen.findByRole('button', { name: 'Pause' });
  expect(JSON.parse(requests.mock.calls[4][1].body)).toEqual({
    portal_name: 'Training',
    client_email: 'client@example.com',
    coach_notes: 'Squats',
    scopes: portal.scopes,
  });
  requests.mockResolvedValueOnce(
    response({ portal: { ...portal, version: 2, status: 'paused' } })
  );
  fireEvent.click(pause);
  expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
  expect(JSON.parse(requests.mock.calls[5][1].body)).toEqual({
    expected_version: 1,
    status: 'paused',
  });
});

it('lets clients review and withdraw the exact scope that they shared', async () => {
  const portal = {
    id: 'p1',
    portal_name: 'Training',
    coach_actor_id: 'coach',
    can_share: true,
    status: 'active',
    scopes: ['workouts:read'],
    version: 1,
    shared_scope: null,
  };
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ portals: [portal] }));
  globalThis.fetch = requests as typeof fetch;
  render(<Batch1ProdWorkbenchPage />);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('tab', { name: /R14-F05/i }));
  requests.mockResolvedValueOnce(
    response({
      portal: { ...portal, version: 2, shared_scope: 'workouts:read' },
    })
  );
  fireEvent.click(await screen.findByText('Share workouts:read count'));
  requests.mockResolvedValueOnce(
    response({
      report: {
        version: 2,
        scope: 'workouts:read',
        entries: 3,
        as_of: '2026-12-30',
      },
    })
  );
  fireEvent.click(await screen.findByText('View workouts:read report'));
  expect(
    await screen.findByText('3 entries in the week ending 2026-12-30')
  ).toBeTruthy();
  requests.mockResolvedValueOnce(
    response({ portal: { ...portal, version: 3 } })
  );
  fireEvent.click(screen.getByText('Stop sharing'));
  await waitFor(() => expect(screen.queryByText('Stop sharing')).toBeNull());
  expect(JSON.parse(requests.mock.calls[6][1].body)).toEqual({
    expected_version: 2,
    scope: null,
  });
});

it('loads only its installed tab on a partial deployment', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f05']}>
      <Batch1ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(
    screen.getByRole('tab', { name: /R14-F05/i }).getAttribute('aria-selected')
  ).toBe('true');
  expect(requests.mock.calls[0][0]).toBe('/api/v2/coach-portals/healthz');
});
