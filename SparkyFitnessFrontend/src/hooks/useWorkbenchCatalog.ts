import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiCall } from '@/api/api';

const catalog = z.object({
  features: z.array(z.string().regex(/^f(0[1-9]|[1-7][0-9]|80)$/)),
});

export function useWorkbenchCatalog() {
  return useQuery({
    queryKey: ['fitness-workbenches'],
    queryFn: async () =>
      catalog.parse(await apiCall<unknown>('/v2/fitness-workbenches')).features,
    retry: false,
  });
}
