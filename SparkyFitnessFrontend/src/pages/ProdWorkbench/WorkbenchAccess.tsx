import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiCall } from '@/api/api';
import { Button } from '@/components/ui/button';

const catalog = z.object({
  features: z.array(z.string().regex(/^f(0[1-9]|[1-7][0-9]|80)$/)),
});
const groups = Array.from({ length: 16 }, (_, i) => ({
  batch: i + 1,
  ids: Array.from(
    { length: 5 },
    (_, j) => 'f' + String(i * 5 + j + 1).padStart(2, '0')
  ),
}));

// Workbenches request all five resources on mount. A partial rollout must
// never submit a form to a missing route or show a silent empty result.
export default function WorkbenchAccess({
  batch,
  children,
}: {
  batch?: number;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['fitness-workbenches'],
    queryFn: async () =>
      catalog.parse(await apiCall<unknown>('/v2/fitness-workbenches')).features,
    retry: false,
  });
  if (query.isPending) return <p role="status">{t('workbench.loading')}</p>;
  if (query.isError)
    return (
      <div role="alert">
        {t('workbench.error')}{' '}
        <Button onClick={() => void query.refetch()}>
          {t('workbench.retry')}
        </Button>
      </div>
    );
  const installed = new Set(query.data);
  const available = groups.filter((group) =>
    group.ids.every((id) => installed.has(id))
  );
  if (batch !== undefined) {
    if (available.some((group) => group.batch === batch))
      return <>{children}</>;
    return (
      <section className="space-y-4 p-6">
        <p role="status">{t('workbench.unavailable')}</p>
        <Link className="underline" to="/prod">
          {t('workbench.title')}
        </Link>
      </section>
    );
  }
  return (
    <section
      aria-labelledby="workbench-title"
      className="mx-auto max-w-5xl space-y-5 p-6"
    >
      <h1 id="workbench-title" className="text-2xl font-semibold">
        {t('workbench.title')}
      </h1>
      {available.length === 0 && <p role="status">{t('workbench.empty')}</p>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {groups.map((group) => {
          const count = group.ids.filter((id) => installed.has(id)).length;
          const label = t('workbench.group' + String(group.batch));
          return (
            <li className="rounded-lg border p-4" key={group.batch}>
              {count === 5 ? (
                <Link
                  className="font-semibold underline"
                  to={'/prod/batch-' + String(group.batch)}
                >
                  {label}
                </Link>
              ) : (
                <span>{label}</span>
              )}
              <p className="text-muted-foreground text-sm">
                {t('workbench.installed', { count })}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
