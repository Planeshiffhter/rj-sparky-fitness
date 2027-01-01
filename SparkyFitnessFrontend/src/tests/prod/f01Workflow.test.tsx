import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch1ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch1ProdWorkbenchPage';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
function response(payload: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
it('Nutrition workflow sends the registered API contract', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(<Batch1ProdWorkbenchPage />);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  requests.mockResolvedValueOnce(
    response(
      { data: { id: 'fruit', meal_name: 'Pear', calories: 80, version: 1 } },
      201
    )
  );
  for (const [label, value] of [
    ['Food name', 'Pear'],
    ['Calories', '80'],
    ['Protein (g)', '1'],
    ['Carbohydrate (g)', '20'],
    ['Fat (g)', '0'],
    ['Diary date (optional)', '2026-12-28'],
  ] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByText('Add Nutrition Log'));
  expect(await screen.findByText('Pear')).toBeTruthy();
  expect(JSON.parse(requests.mock.calls[2][1].body)).toEqual({
    meal_name: 'Pear',
    calories: 80,
    protein_g: 1,
    carbs_g: 20,
    fat_g: 0,
    diary: { day: '2026-12-28', meal: 'breakfast' },
  });
});
