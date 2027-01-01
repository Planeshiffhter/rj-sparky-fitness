import React, { useState } from 'react';
import {
  type Batch3TabId,
  useBatch3ProdWorkbench,
} from '@/hooks/Prod/useBatch3ProdWorkbench';

const TABS: ReadonlyArray<{ id: Batch3TabId; code: string; label: string }> = [
  { id: 'f11', code: 'R14-F11', label: 'Telemetry SLO' },
  { id: 'f12', code: 'R14-F12', label: 'MCP Contract' },
  { id: 'f13', code: 'R14-F13', label: 'CloudEvents Outbox' },
  { id: 'f14', code: 'R14-F14', label: 'Hybrid Search' },
  { id: 'f15', code: 'R14-F15', label: 'CI Quality Suite' },
];

export const Batch3ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch3ProdWorkbench();
  const [serviceName, setServiceName] = useState('');
  const [toolName, setToolName] = useState('');
  const [eventType, setEventType] = useState(
    'com.vitatalent.workout.completed.v1'
  );
  const [indexName, setIndexName] = useState('workouts_idx');
  const [suiteName, setSuiteName] = useState('contract-suite');

  const healthLabel = wb.health
    ? wb.health.degraded || wb.health.status === 'degraded'
      ? 'Degraded'
      : 'Healthy'
    : 'Unknown';

  return (
    <main
      className="mx-auto max-w-5xl p-6 space-y-6"
      aria-label="Production Batch 3 Workbench"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">
            SparkyFitness Production Suite (Batch 3)
          </h1>
          <p className="text-sm text-muted-foreground">
            Live authenticated CRUD controls for R14-F11 through R14-F15
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            data-testid="batch3-health-badge"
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
        aria-label="Batch 3 Features"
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
          Loading Batch 3 records...
        </p>
      )}

      {wb.activeTab === 'f11' && (
        <section aria-label="Telemetry SLO Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!serviceName.trim()) return;
              void wb.addWindow(serviceName.trim()).then((ok) => {
                if (ok) setServiceName('');
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Service name"
              placeholder="Service name"
              value={serviceName}
              onChange={(e) => setServiceName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Add SLO Window
            </button>
          </form>
          {wb.windows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No telemetry windows recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.windows.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.service_name}</strong> ({row.status}, v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.closeWindow(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeWindow(row.id)}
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

      {wb.activeTab === 'f12' && (
        <section aria-label="MCP Contract Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!toolName.trim()) return;
              void wb.addInvocation(toolName.trim()).then((ok) => {
                if (ok) setToolName('');
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Tool name"
              placeholder="MCP tool name"
              value={toolName}
              onChange={(e) => setToolName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Invoke MCP Tool
            </button>
          </form>
          {wb.invocations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No MCP invocations queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.invocations.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.tool_name}</strong> ({row.approval_status}, v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.approveInvocation(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeInvocation(row.id)}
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

      {wb.activeTab === 'f13' && (
        <section aria-label="CloudEvents Outbox Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!eventType.trim()) return;
              void wb.addEvent(eventType.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Event type"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Enqueue Event
            </button>
          </form>
          {wb.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No outbox events queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.events.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.event_type}</strong> ({row.dispatch_status}, v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.markEventDispatched(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark Dispatched
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeEvent(row.id)}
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

      {wb.activeTab === 'f14' && (
        <section aria-label="Hybrid Search Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!indexName.trim()) return;
              void wb.addCheckpoint(indexName.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Index name"
              value={indexName}
              onChange={(e) => setIndexName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Create Checkpoint
            </button>
          </form>
          {wb.checkpoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No search checkpoints yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.checkpoints.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.index_name}</strong> ({row.status}, v
                    {String(row.version)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.markCheckpointSyncing(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark Syncing
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeCheckpoint(row.id)}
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

      {wb.activeTab === 'f15' && (
        <section aria-label="CI Quality Suite Panel" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!suiteName.trim()) return;
              void wb.addSnapshot(suiteName.trim());
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              aria-label="Suite name"
              value={suiteName}
              onChange={(e) => setSuiteName(e.target.value)}
              className="rounded border px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded border px-4 py-1.5 text-sm font-medium"
            >
              Record Snapshot
            </button>
          </form>
          {wb.snapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No CI snapshots recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.snapshots.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    <strong>{row.suite_name}</strong> ({row.status},{' '}
                    {String(row.tests_passed)}/{String(row.tests_total)})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void wb.markSnapshotDegraded(row)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark Degraded
                    </button>
                    <button
                      type="button"
                      onClick={() => void wb.removeSnapshot(row.id)}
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

export default Batch3ProdWorkbenchPage;
