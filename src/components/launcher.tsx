'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  TimerOff,
} from 'lucide-react';

interface LauncherProps {
  portalUrl: string;
}

const ORDER_KEYS = Array.from({ length: 30 }, (_, index) => `ORD-2026-${String(index + 1).padStart(4, '0')}`);

export function Launcher({ portalUrl }: LauncherProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [dropEnabled, setDropEnabled] = useState(true);
  const [dropKey, setDropKey] = useState('ORD-2026-0018');
  const [failEnabled, setFailEnabled] = useState(false);
  const [failKey, setFailKey] = useState('ORD-2026-0003');
  const [domVariant, setDomVariant] = useState(false);
  const [excelHeaded, setExcelHeaded] = useState(false);

  const [pageFaultEnabled, setPageFaultEnabled] = useState(true);
  const [pageFaultPage, setPageFaultPage] = useState(2);
  const [invoiceHeaded, setInvoiceHeaded] = useState(false);

  async function launch(scenarioId: 'excel-to-form' | 'invoice-collector') {
    if (busy) return;
    setError(null);
    setBusy(scenarioId);
    const faults =
      scenarioId === 'excel-to-form'
        ? {
            dropResponseAfterWriteAtKey: dropEnabled ? dropKey : null,
            failBeforeWriteAtKey: failEnabled ? failKey : null,
            domVariant,
            invoiceFailPage: null,
          }
        : {
            dropResponseAfterWriteAtKey: null,
            failBeforeWriteAtKey: null,
            domVariant: false,
            invoiceFailPage: pageFaultEnabled ? pageFaultPage : null,
          };
    try {
      const response = await fetch('/api/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId,
          faults,
          headless: !(scenarioId === 'excel-to-form' ? excelHeaded : invoiceHeaded),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { batchId?: string; error?: { code?: string; message?: string } }
        | null;
      if (!response.ok || !payload?.batchId) {
        setError(payload?.error?.message ?? `Could not start batch (HTTP ${response.status})`);
        setBusy(null);
        return;
      }
      router.push(`/batches/${payload.batchId}`);
    } catch {
      setError('Network error while starting the batch. Check that the mock portal and app server are running.');
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {error ? (
        <div className="alert alert-bad fade-up" role="alert" data-testid="launch-error">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Batch was not started</p>
            <p className="mt-0.5 text-xs leading-5">{error}</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Scenario 01 */}
        <section className="card relative flex flex-col overflow-hidden" data-testid="scenario-excel">
          <span className="absolute inset-x-0 top-0 h-[3px] bg-flow-500" />
          <div className="flex items-start justify-between gap-4 px-5 pb-4 pt-6 sm:px-6">
            <div>
              <p className="kicker">Scenario 01 · Batch data entry</p>
              <h2 className="mt-1.5 text-xl font-semibold tracking-[-0.025em] text-ink-950">Excel-to-Form Assistant</h2>
              <p className="mt-2 text-sm leading-6 text-ink-500">
                30 service entries from <span className="font-mono text-xs text-ink-700">form_batch_30rows.xlsx</span>{' '}
                are typed into the legacy portal by Playwright. A dropped response at row 18 must not become a duplicate
                entry.
              </p>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-flow-100 text-flow-700">
              <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>

          <div className="mx-5 mb-4 rounded-xl border border-ink-100 bg-paper p-4 sm:mx-6" data-testid="excel-faults">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-500">
                Fault injection
              </p>
              <span className="chip">mock-portal :4010</span>
            </div>

            <label className="mt-3 flex items-start gap-2.5 text-sm text-ink-800">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[#0891b2]"
                checked={dropEnabled}
                onChange={(event) => setDropEnabled(event.target.checked)}
                data-testid="excel-drop-enabled"
              />
              <span className="flex-1">
                <span className="font-semibold">Drop response after write</span>
                <span className="mt-0.5 block text-xs leading-5 text-ink-500">
                  Portal commits the row and receipt, then kills the connection → ClickFlow must mark UNKNOWN and stop.
                </span>
              </span>
            </label>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-6">
              <span className="text-xs text-ink-500">at row</span>
              <select
                className="select w-44 py-1.5 font-mono text-xs"
                value={dropKey}
                onChange={(event) => setDropKey(event.target.value)}
                disabled={!dropEnabled}
                data-testid="excel-drop-key"
              >
                {ORDER_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 border-t border-ink-100 pt-3">
              <label className="flex items-start gap-2.5 text-sm text-ink-800">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-[#0891b2]"
                  checked={failEnabled}
                  onChange={(event) => setFailEnabled(event.target.checked)}
                  data-testid="excel-fail-enabled"
                />
                <span className="flex-1">
                  <span className="font-semibold">Fail before write (HTTP 500)</span>
                  <span className="mt-0.5 block text-xs leading-5 text-ink-500">
                    Confirmed unwritten → FAILED, run continues; recovery retries the failed row directly.
                  </span>
                </span>
              </label>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-6">
                <span className="text-xs text-ink-500">at row</span>
                <select
                  className="select w-44 py-1.5 font-mono text-xs"
                  value={failKey}
                  onChange={(event) => setFailKey(event.target.value)}
                  disabled={!failEnabled}
                  data-testid="excel-fail-key"
                >
                  {ORDER_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-ink-100 pt-3 text-xs text-ink-600">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#0891b2]"
                  checked={domVariant}
                  onChange={(event) => setDomVariant(event.target.checked)}
                  data-testid="excel-dom-variant"
                />
                DOM variant: button says “Send entry”
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#0891b2]"
                  checked={excelHeaded}
                  onChange={(event) => setExcelHeaded(event.target.checked)}
                />
                Show browser window
              </label>
            </div>
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 px-5 py-4 sm:px-6">
            <p className="flex items-center gap-1.5 text-xs text-ink-400">
              <ShieldCheck className="h-3.5 w-3.5 text-flow-600" aria-hidden="true" />
              Halts on UNKNOWN · reconciles by business key · writes result.xlsx
            </p>
            <button
              type="button"
              className="btn btn-flow"
              disabled={busy !== null}
              onClick={() => void launch('excel-to-form')}
              data-testid="start-excel"
            >
              {busy === 'excel-to-form' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {busy === 'excel-to-form' ? 'Launching runner…' : 'Run 30-row batch'}
            </button>
          </div>
        </section>

        {/* Scenario 02 */}
        <section className="card relative flex flex-col overflow-hidden" data-testid="scenario-invoice">
          <span className="absolute inset-x-0 top-0 h-[3px] bg-rec-600" />
          <div className="flex items-start justify-between gap-4 px-5 pb-4 pt-6 sm:px-6">
            <div>
              <p className="kicker text-rec-700">Scenario 02 · Document collection</p>
              <h2 className="mt-1.5 text-xl font-semibold tracking-[-0.025em] text-ink-950">Invoice Collector</h2>
              <p className="mt-2 text-sm leading-6 text-ink-500">
                Collect all 18 PDF invoices from a 3-page legacy Invoice Center. Page 2 can time out mid-run; recovery
                skips already archived invoices and verifies every file with SHA-256.
              </p>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rec-100 text-rec-700">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>

          <div className="mx-5 mb-4 rounded-xl border border-ink-100 bg-paper p-4 sm:mx-6" data-testid="invoice-faults">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-500">
                Fault injection
              </p>
              <span className="chip">mock-portal :4010</span>
            </div>

            <label className="mt-3 flex items-start gap-2.5 text-sm text-ink-800">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[#7c3aed]"
                checked={pageFaultEnabled}
                onChange={(event) => setPageFaultEnabled(event.target.checked)}
                data-testid="invoice-fail-enabled"
              />
              <span className="flex-1">
                <span className="font-semibold">Invoice page timeout</span>
                <span className="mt-0.5 block text-xs leading-5 text-ink-500">
                  The portal holds the selected page past the 3.5s navigation budget → run halts, already archived
                  invoices stay SUCCESS.
                </span>
              </span>
            </label>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-6">
              <span className="text-xs text-ink-500">timeout on page</span>
              <select
                className="select w-28 py-1.5 font-mono text-xs"
                value={pageFaultPage}
                onChange={(event) => setPageFaultPage(Number(event.target.value))}
                disabled={!pageFaultEnabled}
                data-testid="invoice-fail-page"
              >
                <option value={1}>Page 1</option>
                <option value={2}>Page 2</option>
                <option value={3}>Page 3</option>
              </select>
            </div>

            <ul className="mt-3 space-y-1.5 border-t border-ink-100 pt-3 text-xs leading-5 text-ink-500">
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok-600" aria-hidden="true" />
                18 mock PDFs · 6 per page · real downloadable documents generated locally
              </li>
              <li className="flex gap-2">
                <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rec-600" aria-hidden="true" />
                Recovery re-verifies archived SHA-256, skips page 1, never downloads an invoice twice
              </li>
              <li className="flex gap-2">
                <TimerOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
                Portal download log proves each invoice was fetched exactly once
              </li>
            </ul>

            <div className="mt-3 border-t border-ink-100 pt-3 text-xs text-ink-600">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#7c3aed]"
                  checked={invoiceHeaded}
                  onChange={(event) => setInvoiceHeaded(event.target.checked)}
                />
                Show browser window
              </label>
            </div>
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 px-5 py-4 sm:px-6">
            <p className="flex items-center gap-1.5 text-xs text-ink-400">
              <ShieldCheck className="h-3.5 w-3.5 text-rec-600" aria-hidden="true" />
              %PDF check · SHA-256 archive · skip-done resume
            </p>
            <button
              type="button"
              className="btn bg-rec-600 text-white hover:bg-rec-700"
              disabled={busy !== null}
              onClick={() => void launch('invoice-collector')}
              data-testid="start-invoice"
            >
              {busy === 'invoice-collector' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {busy === 'invoice-collector' ? 'Launching collector…' : 'Collect 18 invoices'}
            </button>
          </div>
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-ink-200/70 bg-white/70 px-4 py-3 text-xs text-ink-500">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Target portal</span>
        <a
          href={`${portalUrl}/form`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-flow-700 hover:underline"
        >
          {portalUrl}
          <ArrowRight className="h-3 w-3 -rotate-45" aria-hidden="true" />
        </a>
        <span className="text-ink-300">·</span>
        <span>Demo login: demo / demo123. All automation targets the bundled mock portal only.</span>
      </div>
    </div>
  );
}
