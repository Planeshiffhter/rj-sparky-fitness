import { WorkbenchFeatures } from '@/hooks/Prod/useInstalledTabs';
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

// An older service catalog must still have the entire batch. Only routes
// declaring independent tab support may be opened on a partial rollout.
export default function WorkbenchAccess({
  batch,
  children,
  profileKey = '',
}: {
  batch?: number;
  children?: ReactNode;
  profileKey?: string;
}) {
  const { t } = useTranslation();
  const query = useWorkbenchCatalog(profileKey);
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
  const installed = new Set(query.data.features);
  const standalone = new Set(query.data.standalone);
  const available = groups.map((group) => {
    const present = group.ids.filter((id) => installed.has(id));
    const tabs =
      present.length === group.ids.length
        ? present
        : present.filter((id) => standalone.has(id));
    return { ...group, tabs, count: present.length };
  });
  if (batch !== undefined) {
    const current = available.find((group) => group.batch === batch);
    if (current?.tabs.length)
      return (
        <WorkbenchFeatures.Provider
          key={JSON.stringify([profileKey, current.tabs])}
          value={current.tabs}
        >
          {children}
        </WorkbenchFeatures.Provider>
      );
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
      {!available.some((group) => group.tabs.length > 0) && (
        <p role="status">{t('workbench.empty')}</p>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {available.map((group) => {
          const count = group.count;
          const label = labels[group.batch - 1];
          return (
            <li className="rounded-lg border p-4" key={group.batch}>
              {group.tabs.length > 0 ? (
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
