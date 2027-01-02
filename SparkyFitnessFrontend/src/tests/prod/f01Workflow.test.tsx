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

it('validates the photo estimate and saves only the corrected macros after confirmation', async () => {
  const totals = {
    calories_kcal: 200,
    protein_g: 3,
    carbs_g: 41,
    fat_g: 2,
    fiber_g: 2,
    sugar_g: 3,
    total_grams: 180,
  };
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(
      response({
        meal_summary: 'Rice bowl',
        overall_confidence: 'medium',
        confidence_reason: 'Portion estimated',
        user_weight_reconciliation: '',
        items: [
          {
            ...totals,
            name: 'Rice',
            estimated_grams: 180,
            portion_description: 'bowl',
            preparation: 'boiled',
            item_confidence: 'medium',
          },
        ],
        totals,
      })
    );
  globalThis.fetch = requests as typeof fetch;
  render(<Batch1ProdWorkbenchPage />);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByLabelText(/Estimate a photo/), {
    target: { files: [new File(['image'], 'meal.png', { type: 'image/png' })] },
  });
  expect(await screen.findByDisplayValue('Rice bowl')).toBeTruthy();
  expect(requests).toHaveBeenCalledTimes(3);
  expect(requests.mock.calls[2][0]).toBe('/api/foods/estimate-food-photo');
  expect(JSON.parse(requests.mock.calls[2][1].body)).toEqual({
    image: 'aW1hZ2U=',
    mime_type: 'image/png',
  });
  requests.mockResolvedValueOnce(
    response(
      {
        data: { id: 'meal', meal_name: 'Rice bowl', calories: 210, version: 1 },
      },
      201
    )
  );
  fireEvent.change(screen.getByLabelText('Calories'), {
    target: { value: '210' },
  });
  fireEvent.click(screen.getByText('Add Nutrition Log'));
  expect(await screen.findByText('Rice bowl')).toBeTruthy();
  expect(JSON.parse(requests.mock.calls[3][1].body)).toEqual({
    meal_name: 'Rice bowl',
    calories: 210,
    protein_g: 3,
    carbs_g: 41,
    fat_g: 2,
  });
});

it('loads only its installed tab on a partial deployment', async () => {
  const requests = jest
    .fn()
    .mockResolvedValueOnce(response({ status: 'ok' }))
    .mockResolvedValueOnce(response({ items: [] }));
  globalThis.fetch = requests as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f01']}>
      <Batch1ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(
    screen.getByRole('tab', { name: /R14-F01/i }).getAttribute('aria-selected')
  ).toBe('true');
  expect(requests.mock.calls[0][0]).toBe('/api/v2/nutrition-logger/healthz');
});
