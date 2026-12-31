'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { FormItemPayload, InvoiceItemPayload } from '@/core/types';
import { itemStats } from '@/core/state-machine';
import type { BatchDetail } from '@/engine/store';
import type { BatchItemRow } from '@/db/schema';
import {
  formatBytes,
  formatClock,
  formatDateTime,
  formatDuration,
  scenarioKicker,
  scenarioTitle,
  shortId,
} from '@/lib/format';
import {
  BatchStatusBadge,
  ItemStatusBadge,
  LogLevelBadge,
  RunModeBadge,
  RunStatusBadge,
} from '@/components/status-badges';

interface BatchDetailViewProps {
  initialDetail: BatchDetail;
  portalUrl: string;
}

function parsePayload(item: BatchItemRow): Partial<FormItemPayload & InvoiceItemPayload> {
  try {
    return JSON.parse(item.payloadJson) as Partial<FormItemPayload & InvoiceItemPayload>;
  } catch {
    return {};
  }
}

export function BatchDetailView({ initialDetail, portalUrl }: BatchDetailViewProps) {
  const batchId = initialDetail.batch.id;
  const [detail, setDetail] = useState<BatchDetail>(initialDetail);
  const [streamTick, setStreamTick] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // Live snapshot stream. Reconnects only when explicitly re-armed (recovery).
  useEffect(() => {
    let source: EventSource | null = null;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      source = new EventSource(`/api/batches/${batchId}/stream`);
      source.onmessage = (event) => {
        try {
          const next = JSON.parse(event.data) as BatchDetail;
          setDetail(next);
          if (next.batch.status !== 'RUNNING') {
            stopped = true;
            source?.close();
          }
        } catch {
          // ignore malformed snapshot
        }
      };
      source.onerror = () => {
        source?.close();
        if (!stopped) retryTimer = setTimeout(connect, 900);
      };
    };
    connect();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      source?.close();
    };
  }, [batchId, streamTick]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [detail.steps.length]);

  const batch = detail.batch;
  const isExcel = batch.scenarioId === 'excel-to-form';
  const running = batch.status === 'RUNNING';
  const stats = useMemo(() => itemStats(detail.items), [detail.items]);
  const report = detail.latestReport;
  const latestRun = detail.runs.length > 0 ? detail.runs[detail.runs.length - 1] : null;
  const evidenceItems = detail.items.filter((item) => Boolean(item.lastScreenshotPath));
  const totalSteps = detail.steps.length;

  async function handleRecover() {
    if (recovering) return;
    setRecovering(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/batches/${batchId}/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ headless: true }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) {
        setActionError(payload?.error?.message ?? `Recovery could not start (HTTP ${response.status})`);
        if (response.status === 409) setStreamTick((tick) => tick + 1);
      } else {
        setStreamTick((tick) => tick + 1);
      }
    } catch {
      setActionError('Network error while starting the recovery run.');
    } finally {
      setRecovering(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="btn btn-ghost btn-sm -ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to control room
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/batches" className="btn btn-ghost btn-sm">
            All batches
          </Link>
          <a
            href={`${portalUrl}${isExcel ? '/form' : '/invoices'}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline btn-sm"
          >
            Open mock portal
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Header */}
      <section className="card relative overflow-hidden p-5 sm:p-6" data-testid="batch-header">
        <span className={`absolute inset-x-0 top-0 h-[3px] ${isExcel ? 'bg-flow-500' : 'bg-rec-600'}`} />
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <span
              className={`hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl sm:flex ${
                isExcel ? 'bg-flow-100 text-flow-700' : 'bg-rec-100 text-rec-700'
              }`}
            >
              {isExcel ? <FileSpreadsheet className="h-6 w-6" aria-hidden="true" /> : <FileText className="h-6 w-6" aria-hidden="true" />}
            </span>
            <div className="min-w-0">
              <p className={`kicker ${isExcel ? '' : 'text-rec-700'}`}>{scenarioKicker(batch.scenarioId)}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-semibold tracking-[-0.03em] text-ink-950 sm:text-[1.8rem]">
                  {scenarioTitle(batch.scenarioId)}
                </h1>
                <BatchStatusBadge status={batch.status} />
              </div>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-ink-500">
                <span data-testid="batch-id">{batch.id}</span>
                <span className="text-ink-300">·</span>
                <span>{batch.totalItems} items</span>
                <span className="text-ink-300">·</span>
                <span>created {formatDateTime(batch.createdAt)}</span>
                {batch.completedAt ? (
                  <>
                    <span className="text-ink-300">·</span>
                    <span>finished {formatDateTime(batch.completedAt)}</span>
                  </>
                ) : null}
              </p>
              <p className="mt-1.5 text-xs text-ink-500">Input: {batch.inputSource}</p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            {!running && batch.status !== 'COMPLETED' ? (
              <button
                type="button"
                className="btn btn-warn"
                onClick={() => void handleRecover()}
                disabled={recovering}
                data-testid="recover-button"
              >
                {recovering ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                )}
                {recovering ? 'Starting recovery…' : 'Run reconciliation recovery'}
              </button>
            ) : null}
            {isExcel && report ? (
              <a href={`/api/batches/${batchId}/result.xlsx`} className="btn btn-outline" data-testid="result-download">
                <Download className="h-4 w-4" aria-hidden="true" />
                form_batch_result.xlsx
              </a>
            ) : null}
          </div>
        </div>

        {actionError ? (
          <div className="alert alert-bad mt-4" role="alert" data-testid="action-error">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="text-xs leading-5">{actionError}</p>
          </div>
        ) : null}
      </section>

      {/* Status banner */}
      {batch.status === 'NEEDS_RECOVERY' ? (
        <div className="alert alert-warn fade-up" role="status" data-testid="status-banner">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Run halted safely — recovery required</p>
            <p className="mt-0.5 text-xs leading-5 opacity-90">
              {stats.UNKNOWN > 0
                ? `${stats.UNKNOWN} item(s) are UNKNOWN because the remote response was lost. ClickFlow will not re-submit them blindly: recovery queries the remote portal by business key, backfills the original receipt, then continues.`
                : `${stats.FAILED} item(s) failed and ${stats.PENDING} remain pending. Recovery clears injected faults, skips SUCCESS items, and retries only confirmed-unwritten rows.`}
            </p>
          </div>
        </div>
      ) : batch.status === 'COMPLETED' ? (
        <div className="alert alert-ok fade-up" role="status" data-testid="status-banner">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Batch completed and reconciled</p>
            <p className="mt-0.5 text-xs leading-5 opacity-90">
              {isExcel
                ? 'All 30 rows are SUCCESS and the remote portal contains exactly one record per business key. form_batch_result.xlsx is ready.'
                : 'All 18 PDF invoices are archived, verified with SHA-256, and the portal download log confirms each was fetched exactly once.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="alert alert-flow fade-up" role="status" data-testid="status-banner">
          <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Run in progress — live log streaming</p>
            <p className="mt-0.5 text-xs leading-5 opacity-90">
              Playwright is driving the mock portal. Status, items, report and log below update automatically.
            </p>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { label: 'Total items', value: batch.totalItems, tone: 'text-ink-950' },
          { label: 'Success', value: stats.SUCCESS, tone: 'text-ok-700' },
          { label: 'UNKNOWN', value: stats.UNKNOWN, tone: 'text-warn-700' },
          { label: 'Failed', value: stats.FAILED, tone: 'text-bad-700' },
          { label: 'Pending', value: stats.PENDING + stats.SUBMITTING, tone: 'text-ink-600' },
          { label: 'Skipped', value: stats.SKIPPED, tone: 'text-ink-500' },
        ].map((stat) => (
          <div key={stat.label} className="card px-4 py-3.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">{stat.label}</p>
            <p className={`mt-1.5 font-mono text-2xl font-semibold leading-none ${stat.tone}`} data-testid={`stat-${stat.label.toLowerCase().replace(/\s+/g, '-')}`}>
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Reconciliation report */}
      <section className="card overflow-hidden" data-testid="report-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink-100 px-5 py-4 sm:px-6">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-500">
              Independent cross-check
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink-950">Reconciliation report</h2>
              {report ? (
                report.complete ? (
                  <span className="badge badge-ok" data-testid="report-status">
                    Balanced
                  </span>
                ) : (
                  <span className="badge badge-warn" data-testid="report-status">
                    Incomplete · recovery required
                  </span>
                )
              ) : null}
            </div>
            <p className="mt-1 text-xs text-ink-500">
              Computed from original input × batch_items × live mock-portal records
              {report ? ` · run ${shortId(report.run_id)} · ${formatDuration(report.elapsed_ms)}` : ''}.
            </p>
          </div>
          {report ? (
            <span className="chip">
              generated {formatDateTime(report.generated_at)}
            </span>
          ) : null}
        </div>

        {report ? (
          <div className="grid gap-3 px-5 py-5 sm:grid-cols-2 sm:px-6 xl:grid-cols-6">
            {[
              {
                key: 'input',
                label: isExcel ? 'Input rows' : 'Invoices',
                value: report.input_count,
                tone: 'text-ink-950',
              },
              {
                key: 'written',
                label: isExcel ? 'Remote written' : 'PDFs archived',
                value: report.remote_written_count,
                tone: report.remote_written_count === report.input_count ? 'text-ok-700' : 'text-warn-700',
              },
              {
                key: 'duplicate',
                label: 'Duplicate writes',
                value: report.duplicate_count,
                tone: report.duplicate_count === 0 ? 'text-ok-700' : 'text-bad-700',
              },
              {
                key: 'missing',
                label: 'Missing',
                value: report.missing_count,
                tone: report.missing_count === 0 ? 'text-ok-700' : 'text-bad-700',
              },
              {
                key: 'faults',
                label: 'Faults injected',
                value: report.faults_injected,
                tone: report.faults_injected > 0 ? 'text-warn-700' : 'text-ink-500',
              },
              {
                key: 'reconciled',
                label: 'Reconciled from UNKNOWN',
                value: report.reconciled_from_unknown,
                tone: report.reconciled_from_unknown > 0 ? 'text-rec-700' : 'text-ink-500',
              },
            ].map((metric) => (
              <div key={metric.key} className="rounded-xl border border-ink-100 bg-paper px-4 py-3.5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">
                  {metric.label}
                </p>
                <p
                  className={`mt-2 font-mono text-[1.85rem] font-semibold leading-none ${metric.tone}`}
                  data-testid={`report-${metric.key}`}
                >
                  {metric.value}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-6 text-sm text-ink-500 sm:px-6">
            Report is generated when the current run finishes. It will show input count, remote written count,
            duplicates, missing items, faults injected and reconciled-from-UNKNOWN.
          </div>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* Items */}
        <section className="card overflow-hidden" data-testid="items-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-4 sm:px-6">
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink-950">Item ledger</h2>
              <p className="mt-0.5 text-xs text-ink-500">
                Primary key (batch_id, business_key) — one row per item across all runs.
              </p>
            </div>
            <span className="chip">{detail.items.length} rows</span>
          </div>
          <div className="table-shell">
            <table className="data-table min-w-[920px]" data-testid="items-table">
              <thead>
                <tr>
                  <th>Business key</th>
                  <th>Details</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>{isExcel ? 'Remote receipt' : 'SHA-256 / archive'}</th>
                  <th>Evidence / last error</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((item) => {
                  const payload = parsePayload(item);
                  const rowTone =
                    item.status === 'UNKNOWN'
                      ? 'bg-warn-50/80'
                      : item.status === 'FAILED'
                        ? 'bg-bad-50/70'
                        : item.status === 'SUBMITTING'
                          ? 'bg-flow-50/70'
                          : '';
                  return (
                    <tr key={item.businessKey} className={rowTone} data-testid={`item-row-${item.businessKey}`}>
                      <td>
                        <span className="font-mono text-xs font-semibold text-ink-900">{item.businessKey}</span>
                        {payload.sourceRow ? (
                          <span className="mt-0.5 block font-mono text-[10px] text-ink-400">Excel row {payload.sourceRow}</span>
                        ) : null}
                      </td>
                      <td>
                        {isExcel ? (
                          <>
                            <span className="text-sm font-medium text-ink-800">{payload.customerName ?? '—'}</span>
                            <span className="mt-0.5 block font-mono text-[11px] text-ink-500">amount {payload.amount ?? '—'}</span>
                          </>
                        ) : (
                          <>
                            <span className="text-sm font-medium text-ink-800">{payload.vendor ?? '—'}</span>
                            <span className="mt-0.5 block font-mono text-[11px] text-ink-500">
                              {payload.currency} {payload.amount} · page {payload.page}
                            </span>
                          </>
                        )}
                      </td>
                      <td data-testid={`item-status-${item.businessKey}`}>
                        <ItemStatusBadge status={item.status} />
                      </td>
                      <td>
                        <span className="font-mono text-xs text-ink-600">{item.attempts}</span>
                      </td>
                      <td>
                        {isExcel ? (
                          item.remoteReceiptId ? (
                            <span className="font-mono text-xs font-semibold text-ok-700">{item.remoteReceiptId}</span>
                          ) : (
                            <span className="text-ink-300">—</span>
                          )
                        ) : payload.sha256 ? (
                          <>
                            <span className="font-mono text-[11px] font-semibold text-ok-700" title={payload.sha256}>
                              {payload.sha256.slice(0, 14)}…
                            </span>
                            <span className="mt-0.5 block font-mono text-[10px] text-ink-400">
                              {payload.filePath} · {payload.bytes ? formatBytes(payload.bytes) : ''}
                            </span>
                          </>
                        ) : (
                          <span className="text-ink-300">—</span>
                        )}
                        {payload.reconciled ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-rec-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] text-rec-700">
                            reconciled
                          </span>
                        ) : null}
                      </td>
                      <td className="max-w-[260px]">
                        {item.lastScreenshotPath ? (
                          <a
                            href={`/api/batches/${batchId}/artifacts/${item.lastScreenshotPath}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-flow-700 hover:underline"
                          >
                            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            failure screenshot
                          </a>
                        ) : null}
                        {item.lastError ? (
                          <span className="mt-1 block break-words text-[11px] leading-5 text-bad-700">{item.lastError}</span>
                        ) : !item.lastScreenshotPath ? (
                          <span className="text-ink-300">—</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right column */}
        <div className="space-y-5">
          <section className="card overflow-hidden" data-testid="runs-card">
            <div className="border-b border-ink-100 px-5 py-4">
              <h2 className="text-base font-semibold tracking-[-0.015em] text-ink-950">Runs</h2>
              <p className="mt-0.5 text-xs text-ink-500">Initial and recovery attempts share one batch ledger.</p>
            </div>
            {detail.runs.length === 0 ? (
              <p className="px-5 py-5 text-sm text-ink-500">No runs recorded yet.</p>
            ) : (
              <ul className="divide-y divide-ink-100">
                {[...detail.runs].reverse().map((run) => {
                  const actions = detail.runItems.filter((entry) => entry.runId === run.id);
                  const reconciled = actions.filter((entry) => entry.actionTaken === 'RECONCILED_EXISTING').length;
                  const skipped = actions.filter((entry) => entry.actionTaken === 'SKIPPED_DONE').length;
                  return (
                    <li key={run.id} className="px-5 py-3.5" data-testid={`run-${run.runMode.toLowerCase()}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <RunModeBadge mode={run.runMode} />
                          <RunStatusBadge status={run.status} />
                        </div>
                        <span className="font-mono text-[11px] text-ink-500">{formatDuration(run.durationMs)}</span>
                      </div>
                      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-500">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatDateTime(run.startedAt)}
                        <span className="text-ink-300">·</span>
                        <span className="font-mono">{shortId(run.id)}</span>
                        <span className="text-ink-300">·</span>
                        <span>{actions.length} item action(s)</span>
                        {reconciled > 0 ? <span className="text-rec-700">· {reconciled} reconciled</span> : null}
                        {skipped > 0 ? <span>· {skipped} skipped</span> : null}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="card overflow-hidden" data-testid="fault-events">
            <div className="flex items-center justify-between border-b border-ink-100 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-ink-950">Injected faults observed</h2>
                <p className="mt-0.5 text-xs text-ink-500">Counted toward faults_injected in the report.</p>
              </div>
              <span className="chip">{detail.faultEvents.length}</span>
            </div>
            {detail.faultEvents.length === 0 ? (
              <p className="px-5 py-4 text-xs text-ink-500">No faults were triggered during this batch.</p>
            ) : (
              <ul className="divide-y divide-ink-100">
                {detail.faultEvents.map((event) => (
                  <li key={event.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-semibold text-warn-700">{event.faultType}</p>
                      <p className="mt-0.5 break-all text-xs text-ink-600">{event.detail}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-ink-400">run {shortId(event.runId, 6)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card overflow-hidden" data-testid="evidence-panel">
            <div className="border-b border-ink-100 px-5 py-4">
              <h2 className="text-base font-semibold tracking-[-0.015em] text-ink-950">Failure evidence</h2>
              <p className="mt-0.5 text-xs text-ink-500">Full-page screenshot and DOM snapshot captured at the failure instant.</p>
            </div>
            {evidenceItems.length === 0 ? (
              <p className="px-5 py-4 text-xs leading-5 text-ink-500">
                {detail.faultEvents.some((event) => event.faultType === 'INVOICE_PAGE_TIMEOUT')
                  ? 'Invoice page timeout was recorded as a run-level fault event (no row was submitted); page evidence is in the run log and fault list.'
                  : 'No failure screenshot was captured for this batch.'}
              </p>
            ) : (
              <div className="space-y-4 px-5 py-4">
                {evidenceItems.map((item) => {
                  const base = `/api/batches/${batchId}/artifacts/${item.lastScreenshotPath ?? ''}`;
                  const domPath = (item.lastScreenshotPath ?? '').replace(/\.png$/i, '.html');
                  return (
                    <div key={item.businessKey}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-xs font-semibold text-ink-800">{item.businessKey}</p>
                        <div className="flex items-center gap-2">
                          <a href={base} target="_blank" rel="noreferrer" className="font-mono text-[10px] font-semibold text-flow-700 hover:underline">
                            screenshot
                          </a>
                          <a
                            href={`/api/batches/${batchId}/artifacts/${domPath}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono text-[10px] font-semibold text-flow-700 hover:underline"
                          >
                            DOM snapshot
                          </a>
                        </div>
                      </div>
                      <a href={base} target="_blank" rel="noreferrer" className="mt-2 block overflow-hidden rounded-xl border border-ink-200 bg-ink-50">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={base} alt={`Failure evidence for ${item.businessKey}`} className="max-h-72 w-full object-cover object-top" />
                      </a>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Live log */}
      <section className="overflow-hidden rounded-2xl border border-ink-800 bg-[#07121f] shadow-card" data-testid="log-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5 text-white">
            <Activity className="h-4 w-4 text-flow-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-[-0.01em]">Live log stream</h2>
            {latestRun ? <RunModeBadge mode={latestRun.runMode} /> : null}
            {running ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-flow-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-flow-400" />
                streaming
              </span>
            ) : (
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-400">stream closed</span>
            )}
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-400">{totalSteps} steps</span>
        </div>
        <div ref={logRef} className="max-h-[380px] min-h-[160px] overflow-auto px-5 py-4" data-testid="run-log">
          {detail.steps.length === 0 ? (
            <p className="font-mono text-xs text-ink-400">Waiting for run steps…</p>
          ) : (
            <div className="space-y-1.5">
              {detail.steps.map((step) => (
                <div key={step.id} className="flex items-start gap-2.5">
                  <span className="shrink-0 text-ink-500">{formatClock(step.timestamp)}</span>
                  <span className="shrink-0">
                    <LogLevelBadge level={step.level} />
                  </span>
                  <span
                    className={`break-words ${
                      step.level === 'ERROR'
                        ? 'text-bad-100'
                        : step.level === 'SUCCESS'
                          ? 'text-emerald-200'
                          : step.level === 'WARN'
                            ? 'text-warn-100'
                            : 'text-ink-100'
                    }`}
                  >
                    {step.message}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        Snapshot stream: Server-Sent Events every 300ms while RUNNING; final snapshot on terminal state.
        <span className="text-ink-300">·</span>
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        Mock portal only — no external websites are automated.
      </div>
    </div>
  );
}
