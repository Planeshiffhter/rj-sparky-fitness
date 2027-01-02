import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiCall } from '@/api/api';

const feature = z.string().regex(/^f(0[1-9]|[1-7][0-9]|80)$/);
const catalog = z.object({
  features: z.array(feature),
  standalone: z.array(feature).default([]),
});

export function useWorkbenchCatalog(profileKey: string) {
  return useQuery({
    queryKey: ['fitness-workbenches', profileKey],
    gcTime: 0,
    queryFn: async () =>
      catalog.parse(await apiCall<unknown>('/v2/fitness-workbenches')),
    retry: false,
  });
}
