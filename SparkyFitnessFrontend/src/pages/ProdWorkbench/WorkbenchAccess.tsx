import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useWorkbenchCatalog } from '@/hooks/useWorkbenchCatalog';
import { Button } from '@/components/ui/button';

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
  const query = useWorkbenchCatalog();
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
  // Keep every label visible to the translation coverage check.
  const labels = [
    t('workbench.group1'),
    t('workbench.group2'),
    t('workbench.group3'),
    t('workbench.group4'),
    t('workbench.group5'),
    t('workbench.group6'),
    t('workbench.group7'),
    t('workbench.group8'),
    t('workbench.group9'),
    t('workbench.group10'),
    t('workbench.group11'),
    t('workbench.group12'),
    t('workbench.group13'),
    t('workbench.group14'),
    t('workbench.group15'),
    t('workbench.group16'),
  ];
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
          const label = labels[group.batch - 1];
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
