import React, { useState } from 'react';
import {
  type Batch4TabId,
  useBatch4ProdWorkbench,
} from '@/hooks/Prod/useBatch4ProdWorkbench';

const TABS: ReadonlyArray<{ id: Batch4TabId; code: string; label: string }> = [
  { id: 'f16', code: 'R14-F16', label: 'SDK Grants' },
  { id: 'f17', code: 'R14-F17', label: 'Storage Partitions' },
  { id: 'f18', code: 'R14-F18', label: 'E2EE Audit Ledger' },
  { id: 'f19', code: 'R14-F19', label: 'Onboarding Importer' },
  { id: 'f20', code: 'R14-F20', label: 'Billing Metering' },
];

export const Batch4ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch4ProdWorkbench();
  const [grantName, setGrantName] = useState('');
  const [tableName, setTableName] = useState('workout_logs');
  const [partitionKey, setPartitionKey] = useState('2026_q4');
  const [resourceId, setResourceId] = useState('vault-doc-01');
  const [secretPayload, setSecretPayload] = useState('');
  const [templateSlug, setTemplateSlug] = useState('strength-starter');
  const [metricName, setMetricName] = useState('ai_tokens');

  const healthLabel = wb.health
    ? wb.health.degraded || wb.health.status === 'degraded'
      ? 'Degraded'
      : 'Healthy'
    : 'Unknown';

  return (
    <main
      className="mx-auto max-w-5xl p-6 space-y-6"
      aria-label="Production Batch 4 Workbench"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">
            SparkyFitness Production Suite (Batch 4)
          </h1>
          <p className="text-sm text-muted-foreground">
            Live authenticated CRUD controls for R14-F16 through R14-F20
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            data-testid="batch4-health-badge"
            className="rounded-full border px-3 py-1 text-xs font-medium"
          >
            Status: {healthLabel}
          </span>
          <button
            type="button"
            onClick={wb.refresh}
            className="rounded border px-3 py-1 text-sm"
          >
            Refresh
          </button>
        </div>
      </header>

      <nav
        role="tablist"
        aria-label="Batch 4 Features"
        className="flex flex-wrap gap-2"
      >
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={wb.activeTab === tab.id}
            onClick={() => wb.selectTab(tab.id)}
            className={`rounded px-3 py-2 text-sm font-medium border ${
              wb.activeTab === tab.id
                ? 'bg-primary text-primary-foreground'
                : ''
            }`}
          >
            {tab.code}: {tab.label}
          </button>
        ))}
      </nav>

      {wb.errorMessage && (
        <div
          role="alert"
          className="rounded border border-red-500 p-3 text-sm text-red-700"
        >
          {wb.errorMessage}
        </div>
      )}

      {wb.successMessage && (
        <div
          role="status"
          className="rounded border border-green-500 p-3 text-sm text-green-700"
        >
          {wb.successMessage}
        </div>
      )}

      {wb.loading && (
        <p role="status" aria-live="polite" className="text-sm">
          Loading Batch 4 records...
        </p>
      )}

      {wb.activeTab === 'f16' && (
        <section aria-label="SDK Grants Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!grantName.trim()) return;
              void wb.addGrant(grantName.trim()).then((ok) => {
                if (ok) setGrantName('');
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Grant name"
              placeholder="SDK grant name"
              value={grantName}
              onChange={(e) => setGrantName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Issue SDK Grant
            </button>
          </form>
          {wb.grants.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No SDK grants issued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.grants.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.grant_name}</strong> ({row.sdk_target},{' '}
                    {row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.rotateGrant(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Rotate
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeGrant(row.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f17' && (
        <section aria-label="Storage Partitions Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!tableName.trim() || !partitionKey.trim()) return;
              void wb.addPartition(tableName.trim(), partitionKey.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Table name"
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Partition key"
              value={partitionKey}
              onChange={(e) => setPartitionKey(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Register Partition
            </button>
          </form>
          {wb.partitions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No storage partitions registered yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.partitions.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>
                      {row.table_name}:{row.partition_key}
                    </strong>{' '}
                    ({row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.archivePartition(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Archive
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removePartition(row.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f18' && (
        <section aria-label="E2EE Audit Ledger Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!resourceId.trim() || !secretPayload.trim()) return;
              void wb
                .addLedgerEntry(resourceId.trim(), secretPayload.trim())
                .then((ok) => {
                  if (ok) setSecretPayload('');
                });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Vault resource ID"
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <input
              aria-label="Sensitive payload"
              type="password"
              placeholder="Sensitive audit payload"
              value={secretPayload}
              onChange={(e) => setSecretPayload(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Seal Audit Entry
            </button>
          </form>
          {wb.ledgerEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No E2EE audit entries yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.ledgerEntries.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.vault_resource_id}</strong> ({row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.verifyLedgerEntry(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeLedgerEntry(row.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f19' && (
        <section aria-label="Onboarding Importer Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!templateSlug.trim()) return;
              void wb.addSession(templateSlug.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Template slug"
              value={templateSlug}
              onChange={(e) => setTemplateSlug(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Start Import Session
            </button>
          </form>
          {wb.sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No onboarding sessions yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.sessions.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.template_slug}</strong> ({row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.completeSession(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Complete
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeSession(row.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f20' && (
        <section aria-label="Billing Metering Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!metricName.trim()) return;
              void wb.addEntitlement(metricName.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Metric name"
              value={metricName}
              onChange={(e) => setMetricName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Add Entitlement
            </button>
          </form>
          {wb.entitlements.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No billing entitlements yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.entitlements.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.metric_name}</strong> (
                    {String(row.usage_consumed)}/{String(row.quota_limit)},{' '}
                    {row.status})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.incrementUsage(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      +50 Usage
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeEntitlement(row.id)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
};

export default Batch4ProdWorkbenchPage;
