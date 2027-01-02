import { WorkbenchFeatures } from '@/hooks/Prod/useInstalledTabs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch2ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch2ProdWorkbenchPage';
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
it('submits a bounded prompt and reviews the actual provider response without changing its status', async () => {
  const row = {
    id: 'x',
    selected_model: 'R38',
    status: 'completed',
    pii_redaction_count: 1,
    metadata_json: { cost_microusd: 100 },
    version: 2,
  };
  const ok = (value: unknown) => ({
    ok: true,
    status: 200,
    json: async () => value,
  });
  const send = jest
    .fn()
    .mockResolvedValueOnce(ok({ status: 'ok' }))
    .mockResolvedValueOnce(ok({ data: [] }))
    .mockResolvedValueOnce(ok({ data: { ...row, answer: 'Provider answer' } }))
    .mockResolvedValueOnce(
      ok({ data: { ...row, metadata_json: { reviewed: true } } })
    );
  globalThis.fetch = send as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f10']}>
      <Batch2ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByLabelText('AI prompt'), {
    target: { value: 'Lunch ideas' },
  });
  fireEvent.click(screen.getByText('Route AI Request'));
  await screen.findByText('Provider answer');
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({
    task_type: 'nutrition',
    prompt: 'Lunch ideas',
    latency_budget_ms: 2500,
    max_cost_microusd: 2000,
  });
  fireEvent.click(screen.getByText('Mark reviewed'));
  await screen.findByText('Reviewed');
  expect(JSON.parse(send.mock.calls[3][1].body)).toEqual({
    reviewed: true,
    expected_version: 2,
  });
});
