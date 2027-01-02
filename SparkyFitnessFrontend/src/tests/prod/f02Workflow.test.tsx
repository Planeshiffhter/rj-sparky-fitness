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
it('Workout workflow sends the registered API contract', async () => {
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
  fireEvent.click(screen.getByRole('tab', { name: /R14-F02/i }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(4));
  requests
    .mockResolvedValueOnce(response({ items: [{ id: 's1', name: 'Squat' }] }))
    .mockResolvedValueOnce(
      response(
        {
          plan: {
            id: 'p1',
            status: 'active',
            plan_name: 'Leg day',
            version: 1,
          },
        },
        201
      )
    )
    .mockResolvedValueOnce(
      response({
        review: 'a'.repeat(64),
        items: [
          {
            exercise_name: 'Squat',
            base_weight_kg: 80,
            next_weight_kg: 82,
            version: 1,
          },
        ],
      })
    );
  fireEvent.change(screen.getByLabelText('Workout plan name'), {
    target: { value: 'Leg day' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Exercise' }), {
    target: { value: 'Squat' },
  });
  fireEvent.click(screen.getByText('Search exercises'));
  await screen.findByRole('option', { name: 'Squat' });
  fireEvent.change(screen.getByLabelText('Load (kg)'), {
    target: { value: '80' },
  });
  fireEvent.click(screen.getByText('Create Plan'));
  fireEvent.click(await screen.findByText('Review next load'));
  expect(await screen.findByText('Squat 82 kg')).toBeTruthy();
  requests.mockResolvedValueOnce(
    response({
      plan: { id: 'p1', version: 2, status: 'active', plan_name: 'Leg day' },
    })
  );
  fireEvent.click(screen.getByText('Apply reviewed loads'));
  expect(await screen.findByText('Training loads updated.')).toBeTruthy();
  expect(requests.mock.calls[7][0]).toBe(
    '/api/v2/workout-planner/plans/p1/progression'
  );
  expect(JSON.parse(requests.mock.calls[7][1].body)).toEqual({
    expected_version: 1,
    review: 'a'.repeat(64),
  });
  expect(
    JSON.parse(requests.mock.calls[5][1].body).exercises[0].exercise_key
  ).toBe('s1');
});

it('loads only its installed tab on a partial deployment', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f02']}>
      <Batch1ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(
    screen.getByRole('tab', { name: /R14-F02/i }).getAttribute('aria-selected')
  ).toBe('true');
  expect(requests.mock.calls[0][0]).toBe('/api/v2/workout-planner/healthz');
});
