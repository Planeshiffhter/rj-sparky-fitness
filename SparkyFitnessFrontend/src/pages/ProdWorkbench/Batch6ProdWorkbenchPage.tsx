import React, { useState } from 'react';
import {
  type Batch6Tab,
  useBatch6ProdWorkbench,
} from '@/hooks/Prod/useBatch6ProdWorkbench';

const TABS: { id: Batch6Tab; label: string }[] = [
  { id: 'f26', label: 'F26 Email Edge' },
  { id: 'f27', label: 'F27 SSO & SCIM' },
  { id: 'f28', label: 'F28 LightRAG Graph' },
  { id: 'f29', label: 'F29 Voice TTS/VAD' },
  { id: 'f30', label: 'F30 Neural OCR' },
];

const Batch6ProdWorkbenchPage: React.FC = () => {
  const wb = useBatch6ProdWorkbench();

  const [recipient, setRecipient] = useState('athlete@sparkyfitness.dev');
  const [enqueueMs, setEnqueueMs] = useState(42);
  const [scimGroup, setScimGroup] = useState('coaches-eu-west');
  const [propMs, setPropMs] = useState(28);
  const [entityKey, setEntityKey] = useState('macro-recovery-protocol');
  const [entityType, setEntityType] = useState('protocol');
  const [queryMs, setQueryMs] = useState(110);
  const [localeCode, setLocaleCode] = useState('en-US');
  const [ttfaMs, setTtfaMs] = useState(145);
  const [sourceDoc, setSourceDoc] = useState('lab-panel-2026.pdf');
  const [confidence, setConfidence] = useState(94);
  const [msPerPage, setMsPerPage] = useState(125);

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">
            SparkyFitness Production Workbench — Batch 6 (R14-F26..R14-F30)
          </h1>
          <p className="text-sm text-muted-foreground">
            Branded Email Edge, Enterprise SSO/SCIM Audit Log, LightRAG Graph,
            Multilingual Voice/TTS, and Neural OCR Ingestion
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            role="status"
            className="rounded px-3 py-1 text-xs font-semibold"
          >
            {wb.degraded ? 'Status: Degraded' : 'Status: Healthy'}
          </span>
          <button
            type="button"
            onClick={() => void wb.refreshAll()}
            className="rounded border px-3 py-1 text-sm"
          >
            Refresh
          </button>
        </div>
      </header>

      {wb.loading && (
        <div role="status" aria-live="polite" className="rounded border p-4">
          Loading Batch 6 production telemetry...
        </div>
      )}

      {wb.error && (
        <div
          role="alert"
          className="rounded border border-red-400 bg-red-50 p-3 text-sm text-red-800"
        >
          {wb.error}
        </div>
      )}

      {wb.successMessage && (
        <div
          role="status"
          className="rounded border border-green-400 bg-green-50 p-3 text-sm text-green-800"
        >
          {wb.successMessage}
        </div>
      )}

      <nav aria-label="Batch 6 Features" className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={wb.activeTab === tab.id}
            onClick={() => wb.setActiveTab(tab.id)}
            className={`rounded border px-3 py-1.5 text-sm font-medium ${
              wb.activeTab === tab.id
                ? 'bg-primary text-primary-foreground'
                : ''
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {wb.activeTab === 'f26' && (
        <section aria-label="F26 Email Edge" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createDelivery(recipient, enqueueMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Recipient Email"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Enqueue Latency ms"
              type="number"
              value={enqueueMs}
              onChange={(e) => setEnqueueMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Enqueue Email
            </button>
          </form>

          {wb.deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No email deliveries recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.deliveries.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {d.direction} ({d.mta_sts_policy}, {d.enqueue_latency_ms}ms,{' '}
                    {d.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteDelivery(d.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f27' && (
        <section aria-label="F27 Enterprise SCIM" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createScimSync(scimGroup, propMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="SCIM Group ID"
              value={scimGroup}
              onChange={(e) => setScimGroup(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Propagation ms"
              type="number"
              value={propMs}
              onChange={(e) => setPropMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Sync SCIM Group
            </button>
          </form>

          {wb.scimSyncs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No SCIM sync events recorded yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.scimSyncs.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {s.scim_group_external_id} ({s.idp_protocol},{' '}
                    {s.propagation_ms}ms, {s.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteScimSync(s.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f28' && (
        <section aria-label="F28 LightRAG Graph" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createGraphEntity(entityKey, entityType, queryMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Entity Key"
              value={entityKey}
              onChange={(e) => setEntityKey(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Entity Type"
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Query P95 ms"
              type="number"
              value={queryMs}
              onChange={(e) => setQueryMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Index Entity
            </button>
          </form>

          {wb.graphEntities.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No LightRAG graph entities indexed yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.graphEntities.map((g) => (
                <li
                  key={g.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {g.entity_key} ({g.entity_type}, {g.query_p95_ms}ms,{' '}
                    {g.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteGraphEntity(g.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f29' && (
        <section aria-label="F29 Voice Multimodal" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createVoiceSession(localeCode, ttfaMs);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-3"
          >
            <input
              aria-label="Locale Code"
              value={localeCode}
              onChange={(e) => setLocaleCode(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="TTFA ms"
              type="number"
              value={ttfaMs}
              onChange={(e) => setTtfaMs(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Start Voice Session
            </button>
          </form>

          {wb.voiceSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No voice sessions started yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.voiceSessions.map((v) => (
                <li
                  key={v.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {v.locale_code} ({v.codec}, TTFA {v.ttfa_ms}ms, {v.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteVoiceSession(v.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {wb.activeTab === 'f30' && (
        <section aria-label="F30 Neural OCR" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wb.createOcrJob(sourceDoc, confidence, msPerPage);
            }}
            className="grid gap-3 rounded border p-4 md:grid-cols-4"
          >
            <input
              aria-label="Source Document"
              value={sourceDoc}
              onChange={(e) => setSourceDoc(e.target.value)}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="Confidence Score"
              type="number"
              min={0}
              max={100}
              value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <input
              aria-label="ms per page"
              type="number"
              value={msPerPage}
              onChange={(e) => setMsPerPage(Number(e.target.value))}
              className="rounded border px-2 py-1 text-sm"
            />
            <button type="submit" className="rounded border px-3 py-1 text-sm">
              Queue OCR Job
            </button>
          </form>

          {wb.ocrJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No OCR extraction jobs queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {wb.ocrJobs.map((j) => (
                <li
                  key={j.id}
                  className="flex items-center justify-between rounded border p-3 text-sm"
                >
                  <span>
                    {j.ocr_engine} ({j.confidence_score}% conf, {j.ms_per_page}
                    ms/page, {j.status})
                  </span>
                  <button
                    type="button"
                    onClick={() => void wb.deleteOcrJob(j.id)}
                    className="rounded border px-2 py-1 text-xs"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
};

export default Batch6ProdWorkbenchPage;
