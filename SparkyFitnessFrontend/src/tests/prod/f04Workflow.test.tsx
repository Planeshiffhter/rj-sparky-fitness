import { WorkbenchFeatures } from '@/hooks/Prod/useInstalledTabs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Batch1ProdWorkbenchPage } from '@/pages/ProdWorkbench/Batch1ProdWorkbenchPage';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
it('isolates the readiness tab, submits a local night and corrects the displayed version', async () => {
  const input = {
    recorded_date: '2026-11-01',
    device_id: 'watch',
    hrv_ms: 71,
    resting_hr_bpm: 50,
    sleep_hours: 7.75,
  };
  const row = {
    ...input,
    id: 'test',
    version: 1,
    missing_reason: 'baseline',
    readiness_score: null,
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
    .mockResolvedValueOnce(ok({ sleep_hours: 7.75 }))
    .mockResolvedValueOnce(ok({ data: row }))
    .mockResolvedValueOnce(ok({ status: 'ok' }))
    .mockResolvedValueOnce(ok({ data: [row] }))
    .mockResolvedValueOnce(ok({ data: { ...row, version: 2 } }))
    .mockResolvedValueOnce(ok({ status: 'ok' }))
    .mockResolvedValueOnce(ok({ data: [{ ...row, version: 2, hrv_ms: 77 }] }));
  globalThis.fetch = send as typeof fetch;
  render(
    <WorkbenchFeatures.Provider value={['f04']}>
      <Batch1ProdWorkbenchPage />
    </WorkbenchFeatures.Provider>
  );
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  for (const [label, value] of [
    ['Wake date', '2026-11-01'],
    ['Device', 'watch'],
    ['HRV (ms)', '71'],
    ['Resting heart rate (bpm)', '50'],
    ['Hours asleep', '6'],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByText('Load sleep from device'));
  await screen.findByText(/Review the imported hours/);
  expect(send.mock.calls[2][0]).toContain('device_id=watch');
  fireEvent.click(screen.getByText('Save night'));
  await screen.findByText(/Learning your baseline/);
  expect(send.mock.calls[3][0]).toBe('/api/v2/biometric-readiness/scores');
  expect(JSON.parse(send.mock.calls[3][1].body)).toEqual(input);
  fireEvent.click(screen.getByText('Correct night'));
  fireEvent.change(screen.getByLabelText('HRV (ms)'), {
    target: { value: '77' },
  });
  fireEvent.click(screen.getByText('Save correction'));
  await screen.findByText(/77 ms/);
  expect(JSON.parse(send.mock.calls[6][1].body)).toEqual({
    expected_version: 1,
    hrv_ms: 77,
    resting_hr_bpm: 50,
    sleep_hours: 7.75,
  });
});
