import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { apiCall } from '@/api/api';
import WorkbenchAccess from '@/pages/ProdWorkbench/WorkbenchAccess';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const getCatalog = jest.mocked(apiCall);
function openPage(batch?: number) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WorkbenchAccess batch={batch}>
          <span>Installed tools</span>
        </WorkbenchAccess>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const features = Array.from(
  { length: 80 },
  (_, i) => 'f' + String(i + 1).padStart(2, '0')
);
beforeEach(() => getCatalog.mockReset());
it('shows only complete groups and links both ends of the catalog', async () => {
  getCatalog.mockResolvedValue({
    features: features.filter((f) => f !== 'f06'),
  });
  openPage();
  expect(screen.getByRole('status')).toHaveTextContent('workbench.loading');
  const links = await screen.findAllByRole('link');
  expect(links).toHaveLength(15);
  expect(links[0]).toHaveTextContent('workbench.group1');
  expect(links[14]).toHaveTextContent('workbench.group16');
  expect(screen.getByText('workbench.group2')).toBeInTheDocument();
  expect(links[0]).toHaveAttribute('href', '/prod/batch-1');
  expect(links[14]).toHaveAttribute('href', '/prod/batch-16');
  expect(screen.queryByRole('link', { name: 'workbench.group2' })).toBeNull();
});
it('reports malformed catalogs and allows retry to an empty state', async () => {
  getCatalog
    .mockResolvedValueOnce({ features: ['f81'] })
    .mockResolvedValueOnce({ features: [] });
  openPage();
  fireEvent.click(await screen.findByRole('button'));
  expect(await screen.findByText('workbench.empty')).toBeInTheDocument();
});
it('blocks deep links to missing routes before loading a form', async () => {
  getCatalog.mockResolvedValue({ features: [] });
  openPage(1);
  expect(await screen.findByRole('status')).toBeInTheDocument();
  expect(await screen.findByText('workbench.unavailable')).toBeInTheDocument();
  expect(screen.queryByText('Installed tools')).toBeNull();
});
it('renders a ready deep link', async () => {
  getCatalog.mockResolvedValue({ features });
  openPage(16);
  expect(await screen.findByText('Installed tools')).toBeInTheDocument();
  expect(getCatalog).toHaveBeenCalledWith('/v2/fitness-workbenches');
});

it('offers individually ready routes without exposing incomplete sibling groups', async () => {
  getCatalog.mockResolvedValue({
    features: ['f01', 'f09'],
    standalone: ['f01', 'f06'],
  });
  openPage();
  const links = await screen.findAllByRole('link');
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAttribute('href', '/prod/batch-1');
});
it('ignores a standalone advertisement for a missing route', async () => {
  getCatalog.mockResolvedValue({ features: ['f03'], standalone: ['f01'] });
  openPage(1);
  expect(await screen.findByText('workbench.unavailable')).toBeInTheDocument();
  expect(screen.queryByText('Installed tools')).toBeNull();
});
