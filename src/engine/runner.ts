import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildInvoiceReconciliationReport, buildExcelReconciliationReport } from '@/core/reconciler';
import {
  batchStatusAfterRun,
  itemStats,
  resolveUnknownOutcome,
} from '@/core/state-machine';
import type {
  FormItemPayload,
  FormRowInput,
  InvoiceItemPayload,
  InvoiceMeta,
  PortalRecord,
  ReconciliationReport,
  RunMode,
} from '@/core/types';
import type { AppDb } from '@/db/client';
import { artifactsRoot, portalBaseUrl } from '@/db/runtime';
import type { BatchRow, RunRow } from '@/db/schema';
import {
  defaultFormDriverFactory,
  defaultInvoiceDriverFactory,
  InvoicePageTimeoutError,
  type FormDriver,
  type FormDriverFactory,
  type InvoiceDriver,
  type InvoiceDriverFactory,
} from './drivers';
import { PortalClient } from './portal-client';
import {
  beginRun,
  completeItem,
  countFaultEvents,
  createBatch,
  finishRun,
  listBatchItems,
  listBatchItems as reloadItems,
  listRunItemsForRun,
  logStep,
  markBatchFailed,
  markItemFailed,
  markItemSubmitting,
  markItemUnknown,
  recordFaultEvent,
  recordRunItem,
  requireBatch,
  resetItemToPending,
  saveReport,
} from './store';
import { writeFormResultWorkbook } from './excel';

export interface RunOptions {
  portalUrl?: string;
  portalClient?: PortalClient;
  formDriverFactory?: FormDriverFactory;
  invoiceDriverFactory?: InvoiceDriverFactory;
  channel?: string;
  headless?: boolean;
}

function batchArtifactsDir(batchId: string): string {
  return path.join(artifactsRoot(), batchId);
}

function shortHash(hash: string): string {
  return hash.slice(0, 12);
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function parseFormPayload(payloadJson: string): FormItemPayload {
  return JSON.parse(payloadJson) as FormItemPayload;
}

function parseInvoicePayload(payloadJson: string): InvoiceItemPayload {
  return JSON.parse(payloadJson) as InvoiceItemPayload;
}

export function buildExcelBatch(
  db: AppDb,
  rows: FormRowInput[],
  inputSource = 'demo-data/form_batch_30rows.xlsx',
): BatchRow {
  return createBatch(db.orm, {
    scenarioId: 'excel-to-form',
    inputSource,
    items: rows.map((row) => ({
      businessKey: row.businessKey,
      payloadJson: JSON.stringify({
        businessKey: row.businessKey,
        customerName: row.customerName,
        amount: row.amount,
        notes: row.notes,
        sourceRow: row.sourceRow,
      } satisfies FormItemPayload),
    })),
  });
}

export function buildInvoiceBatch(
  db: AppDb,
  invoices: InvoiceMeta[],
  inputSource = 'mock-portal:/invoices (18 invoices, 3 pages)',
): BatchRow {
  return createBatch(db.orm, {
    scenarioId: 'invoice-collector',
    inputSource,
    items: invoices.map((invoice) => ({
      businessKey: invoice.invoiceNo,
      payloadJson: JSON.stringify({
        invoiceNo: invoice.invoiceNo,
        vendor: invoice.vendor,
        issueDate: invoice.issueDate,
        currency: invoice.currency,
        amount: invoice.amount,
        page: invoice.page,
      } satisfies InvoiceItemPayload),
    })),
  });
}

/**
 * Excel-to-Form run. Every state transition is persisted before the next
 * side effect; UNKNOWN halts the run so later rows are never touched until a
 * reconciliation run has checked the remote portal.
 */
export async function executeExcelRun(
  db: AppDb,
  params: { batchId: string; runId: string; mode: RunMode; options?: RunOptions },
): Promise<ReconciliationReport> {
  const { batchId, runId, mode } = params;
  const options = params.options ?? {};
  const startedAt = Date.now();
  const portal = options.portalClient ?? new PortalClient(options.portalUrl ?? portalBaseUrl());
  const artifactsDir = batchArtifactsDir(batchId);
  fs.mkdirSync(artifactsDir, { recursive: true });

  const initialItems = listBatchItems(db.orm, batchId);
  const inputRows: FormRowInput[] = initialItems.map((item) => {
    const payload = parseFormPayload(item.payloadJson);
    return {
      businessKey: payload.businessKey,
      customerName: payload.customerName,
      amount: payload.amount,
      notes: payload.notes ?? '',
      sourceRow: payload.sourceRow ?? 0,
    };
  });

  let driver: FormDriver | null = null;
  let abortedForUnknown = false;
  let crashed = false;

  logStep(db.orm, runId, 'INFO', `[${mode}] Excel-to-Form run started · ${initialItems.length} rows · portal ${portal.baseUrl}`);

  try {
    driver = await (options.formDriverFactory ?? defaultFormDriverFactory)({
      batchId,
      runId,
      artifactsDir,
      portalUrl: portal.baseUrl,
      channel: options.channel,
      headless: options.headless,
    });
    await driver.open();
    logStep(db.orm, runId, 'INFO', 'Portal session established and Service Entry form loaded');

    for (const item of initialItems) {
      const payload = parseFormPayload(item.payloadJson);
      const key = item.businessKey;

      if (item.status === 'SUCCESS') {
        recordRunItem(db.orm, { runId, batchId, businessKey: key, actionTaken: 'SKIPPED_DONE' });
        logStep(db.orm, runId, 'INFO', `SKIP ${key} · already SUCCESS (${item.remoteReceiptId ?? 'receipt on file'})`);
        continue;
      }
      if (item.status === 'SKIPPED') {
        recordRunItem(db.orm, { runId, batchId, businessKey: key, actionTaken: 'SKIPPED_DONE' });
        continue;
      }

      if (item.status === 'UNKNOWN' || item.status === 'SUBMITTING') {
        logStep(
          db.orm,
          runId,
          'WARN',
          `RECONCILE ${key} · status ${item.status} → querying remote by business key (no blind retry)`,
        );
        let remote: { records: PortalRecord[] };
        try {
          remote = await portal.findRecord(key);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          logStep(db.orm, runId, 'ERROR', `Reconcile query failed for ${key}: ${message} · halting run`);
          crashed = true;
          break;
        }
        const resolution = resolveUnknownOutcome(remote.records.length > 0);
        if (!resolution.resubmit) {
          const record = remote.records[0]!;
          completeItem(db.orm, {
            batchId,
            businessKey: key,
            receiptId: record.receiptId,
            payloadPatch: { receiptId: record.receiptId, remoteRecordId: record.id, reconciled: true },
          });
          recordRunItem(db.orm, { runId, batchId, businessKey: key, actionTaken: 'RECONCILED_EXISTING' });
          logStep(
            db.orm,
            runId,
            'SUCCESS',
            `RECONCILED ${key} → ${record.receiptId} · remote record already exists, zero duplicate POST`,
          );
          continue;
        }
        logStep(db.orm, runId, 'WARN', `${key} absent remotely · safe to resubmit`);
      } else if (item.status === 'FAILED') {
        logStep(db.orm, runId, 'WARN', `RETRY ${key} · previous failure was confirmed not written`);
      } else if (item.status !== 'PENDING') {
        logStep(db.orm, runId, 'WARN', `SKIP ${key} · unexpected status ${item.status}`);
        continue;
      }

      markItemSubmitting(db.orm, batchId, key);
      const attemptStart = Date.now();
      let result;
      try {
        result = await driver.submit(payload);
      } catch (error) {
        result = {
          outcome: 'AMBIGUOUS' as const,
          error: error instanceof Error ? error.message : String(error),
          screenshotPath: null,
        };
      }
      const durationMs = Date.now() - attemptStart;

      if (result.outcome === 'SUCCESS' && result.receiptId) {
        completeItem(db.orm, {
          batchId,
          businessKey: key,
          receiptId: result.receiptId,
          payloadPatch: {
            receiptId: result.receiptId,
            remoteRecordId: result.remoteRecordId,
            reconciled: false,
          },
        });
        recordRunItem(db.orm, {
          runId,
          batchId,
          businessKey: key,
          actionTaken: 'SUBMITTED',
          durationMs,
        });
        logStep(db.orm, runId, 'SUCCESS', `ACCEPTED ${key} → ${result.receiptId} (${durationMs}ms)`);
        continue;
      }

      if (result.outcome === 'REMOTE_5XX') {
        markItemFailed(db.orm, {
          batchId,
          businessKey: key,
          error: result.error ?? 'Remote 5xx before write',
          screenshotPath: result.screenshotPath ?? null,
        });
        recordFaultEvent(db.orm, {
          batchId,
          runId,
          faultType: 'FAIL_BEFORE_WRITE',
          detail: key,
        });
        recordRunItem(db.orm, {
          runId,
          batchId,
          businessKey: key,
          actionTaken: 'FAILED',
          durationMs,
          screenshotPath: result.screenshotPath ?? null,
        });
        logStep(
          db.orm,
          runId,
          'ERROR',
          `FAILED ${key} · ${result.error ?? 'remote 5xx'} · confirmed not written; recovery will retry`,
        );
        continue;
      }

      // AMBIGUOUS: the remote may have committed. Never retry blindly; halt.
      markItemUnknown(db.orm, {
        batchId,
        businessKey: key,
        error: result.error ?? 'Ambiguous submit failure',
        screenshotPath: result.screenshotPath ?? null,
      });
      recordFaultEvent(db.orm, {
        batchId,
        runId,
        faultType: 'DROP_RESPONSE_AFTER_WRITE',
        detail: key,
      });
      recordRunItem(db.orm, {
        runId,
        batchId,
        businessKey: key,
        actionTaken: 'MARKED_UNKNOWN',
        durationMs,
        screenshotPath: result.screenshotPath ?? null,
      });
      logStep(
        db.orm,
        runId,
        'ERROR',
        `UNKNOWN ${key} · ${result.error ?? 'no response'} · screenshot/DOM saved${result.screenshotPath ? ` (${result.screenshotPath})` : ''} · halting run (no blind retry)`,
      );
      abortedForUnknown = true;
      break;
    }
  } catch (error) {
    crashed = true;
    logStep(db.orm, runId, 'ERROR', `Run crashed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await driver?.close().catch(() => undefined);
  }

  const finalItems = reloadItems(db.orm, batchId);
  const stats = itemStats(finalItems);
  const status = crashed
    ? 'FAILED'
    : batchStatusAfterRun({
        abortedForUnknown,
        failedCount: stats.FAILED + stats.UNKNOWN + stats.SUBMITTING,
        pendingCount: stats.PENDING,
      });

  let remoteRecords: PortalRecord[] = [];
  try {
    remoteRecords = await portal.listRecords();
  } catch (error) {
    logStep(db.orm, runId, 'ERROR', `Could not fetch remote records for reconciliation report: ${error instanceof Error ? error.message : String(error)}`);
  }
  const reconciledKeys = listRunItemsForRun(db.orm, runId)
    .filter((entry) => entry.actionTaken === 'RECONCILED_EXISTING')
    .map((entry) => entry.businessKey);
  const report = buildExcelReconciliationReport({
    batchId,
    runId,
    inputRows,
    batchItems: finalItems,
    remoteRecords,
    reconciledKeys,
    faultsInjected: countFaultEvents(db.orm, batchId),
    elapsedMs: Date.now() - startedAt,
  });
  saveReport(db.orm, { batchId, runId, report });

  logStep(
    db.orm,
    runId,
    status === 'COMPLETED' ? 'SUCCESS' : 'WARN',
    `[${mode}] finished ${status} · input=${report.input_count} written=${report.remote_written_count} duplicate=${report.duplicate_count} missing=${report.missing_count} faults=${report.faults_injected} reconciled=${report.reconciled_from_unknown} · ${report.elapsed_ms}ms`,
  );
  finishRun(db.orm, { runId, batchId, status, durationMs: report.elapsed_ms });

  try {
    const batch = requireBatch(db.orm, batchId);
    await writeFormResultWorkbook(path.join(artifactsDir, 'form_batch_result.xlsx'), batch, finalItems);
  } catch (error) {
    logStep(db.orm, runId, 'WARN', `Result workbook could not be written: ${error instanceof Error ? error.message : String(error)}`);
  }
  return report;
}

/**
 * Invoice collector run. Pages are loaded through Playwright, PDFs are fetched
 * with the authenticated browser context, verified (%PDF + SHA-256) and stored
 * under data/artifacts/<batchId>/invoices/. SUCCESS items are skipped on
 * recovery after their archived file's SHA-256 is re-verified.
 */
export async function executeInvoiceRun(
  db: AppDb,
  params: { batchId: string; runId: string; mode: RunMode; options?: RunOptions },
): Promise<ReconciliationReport> {
  const { batchId, runId, mode } = params;
  const options = params.options ?? {};
  const startedAt = Date.now();
  const portal = options.portalClient ?? new PortalClient(options.portalUrl ?? portalBaseUrl());
  const artifactsDir = batchArtifactsDir(batchId);
  fs.mkdirSync(artifactsDir, { recursive: true });

  const initialItems = listBatchItems(db.orm, batchId);
  const invoiceNos = initialItems.map((item) => item.businessKey);

  let driver: InvoiceDriver | null = null;
  let aborted = false;
  let crashed = false;

  logStep(db.orm, runId, 'INFO', `[${mode}] Invoice Collector run started · ${initialItems.length} invoices · portal ${portal.baseUrl}`);

  try {
    driver = await (options.invoiceDriverFactory ?? defaultInvoiceDriverFactory)({
      batchId,
      runId,
      artifactsDir,
      portalUrl: portal.baseUrl,
      channel: options.channel,
      headless: options.headless,
    });
    await driver.open();
    logStep(db.orm, runId, 'INFO', 'Portal session established and Invoice Center loaded');

    // Verify already archived invoices before trusting SUCCESS state.
    for (const item of initialItems) {
      if (item.status !== 'SUCCESS') continue;
      const payload = parseInvoicePayload(item.payloadJson);
      const abs = payload.filePath ? path.join(artifactsDir, payload.filePath) : null;
      let valid = false;
      if (abs && fs.existsSync(abs)) {
        const bytes = fs.readFileSync(abs);
        valid = sha256Hex(bytes) === payload.sha256;
      }
      if (!valid) {
        resetItemToPending(db.orm, {
          batchId,
          businessKey: item.businessKey,
          reason: 'Archived PDF missing or SHA-256 mismatch — queued for re-download',
        });
        logStep(db.orm, runId, 'WARN', `ARCHIVE CHECK ${item.businessKey} · artifact missing or corrupt, reset to PENDING`);
      } else {
        recordRunItem(db.orm, { runId, batchId, businessKey: item.businessKey, actionTaken: 'SKIPPED_DONE' });
        logStep(
          db.orm,
          runId,
          'INFO',
          `SKIP ${item.businessKey} · archived PDF verified (sha256 ${shortHash(payload.sha256 ?? '')})`,
        );
      }
    }

    const itemsAfterCheck = reloadItems(db.orm, batchId);
    const pages = Array.from(new Set(itemsAfterCheck.map((item) => parseInvoicePayload(item.payloadJson).page))).sort(
      (a, b) => a - b,
    );

    for (const page of pages) {
      const pagePending = itemsAfterCheck.filter((item) => {
        const payload = parseInvoicePayload(item.payloadJson);
        return payload.page === page && item.status !== 'SUCCESS' && item.status !== 'SKIPPED';
      });
      if (pagePending.length === 0) {
        logStep(db.orm, runId, 'INFO', `Page ${page} already complete · skipping page load`);
        continue;
      }

      logStep(db.orm, runId, 'INFO', `Opening Invoice Center page ${page} · ${pagePending.length} invoice(s) pending`);
      let invoiceNosOnPage: string[];
      try {
        invoiceNosOnPage = await driver.loadPage(page);
      } catch (error) {
        if (error instanceof InvoicePageTimeoutError) {
          recordFaultEvent(db.orm, {
            batchId,
            runId,
            faultType: 'INVOICE_PAGE_TIMEOUT',
            detail: `page=${page}`,
          });
          logStep(
            db.orm,
            runId,
            'ERROR',
            `Page ${page} timed out · ${error.message} · fault recorded, halting run; remaining invoices stay PENDING`,
          );
          aborted = true;
          break;
        }
        throw error;
      }

      logStep(db.orm, runId, 'INFO', `Page ${page} returned ${invoiceNosOnPage.length} invoice row(s)`);

      for (const invoiceNo of invoiceNosOnPage) {
        const item = itemsAfterCheck.find((candidate) => candidate.businessKey === invoiceNo);
        if (!item) continue; // row not part of this batch
        if (item.status === 'SUCCESS' || item.status === 'SKIPPED') continue;

        markItemSubmitting(db.orm, batchId, invoiceNo);
        const attemptStart = Date.now();
        try {
          const buffer = await driver.downloadInvoice(invoiceNo);
          if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
            throw new Error('Downloaded payload is not a valid PDF (missing %PDF- header)');
          }
          const hash = sha256Hex(buffer);
          const relativePath = `invoices/${invoiceNo}.pdf`;
          const abs = path.join(artifactsDir, relativePath);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, buffer);
          completeItem(db.orm, {
            batchId,
            businessKey: invoiceNo,
            receiptId: invoiceNo,
            payloadPatch: { filePath: relativePath, sha256: hash, bytes: buffer.length },
          });
          recordRunItem(db.orm, {
            runId,
            batchId,
            businessKey: invoiceNo,
            actionTaken: 'DOWNLOADED',
            durationMs: Date.now() - attemptStart,
          });
          logStep(
            db.orm,
            runId,
            'SUCCESS',
            `DOWNLOADED ${invoiceNo} · ${buffer.length} bytes · sha256 ${shortHash(hash)} · archived`,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          markItemFailed(db.orm, { batchId, businessKey: invoiceNo, error: message });
          recordRunItem(db.orm, {
            runId,
            batchId,
            businessKey: invoiceNo,
            actionTaken: 'FAILED',
            durationMs: Date.now() - attemptStart,
          });
          logStep(db.orm, runId, 'ERROR', `DOWNLOAD FAILED ${invoiceNo} · ${message}`);
        }
      }
    }
  } catch (error) {
    crashed = true;
    logStep(db.orm, runId, 'ERROR', `Run crashed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await driver?.close().catch(() => undefined);
  }

  const finalItems = reloadItems(db.orm, batchId);
  const stats = itemStats(finalItems);
  const status = crashed
    ? 'FAILED'
    : batchStatusAfterRun({
        abortedForUnknown: aborted,
        failedCount: stats.FAILED + stats.SUBMITTING,
        pendingCount: stats.PENDING,
      });

  let downloadCounts: Record<string, number> = {};
  try {
    downloadCounts = await portal.getDownloadCounts();
  } catch (error) {
    logStep(db.orm, runId, 'ERROR', `Could not fetch portal download counters: ${error instanceof Error ? error.message : String(error)}`);
  }
  const skippedExisting = listRunItemsForRun(db.orm, runId)
    .filter((entry) => entry.actionTaken === 'SKIPPED_DONE')
    .map((entry) => entry.businessKey);

  const report = buildInvoiceReconciliationReport({
    batchId,
    runId,
    invoiceNos,
    batchItems: finalItems,
    downloadCounts,
    skippedExisting,
    faultsInjected: countFaultEvents(db.orm, batchId),
    elapsedMs: Date.now() - startedAt,
  });
  saveReport(db.orm, { batchId, runId, report });

  logStep(
    db.orm,
    runId,
    status === 'COMPLETED' ? 'SUCCESS' : 'WARN',
    `[${mode}] finished ${status} · input=${report.input_count} downloaded=${report.remote_written_count} duplicate=${report.duplicate_count} missing=${report.missing_count} skipped_existing=${report.details?.skipped_existing ?? 0} · ${report.elapsed_ms}ms`,
  );
  finishRun(db.orm, { runId, batchId, status, durationMs: report.elapsed_ms });
  return report;
}

function launchInBackground(promise: Promise<unknown>, db: AppDb, batchId: string, runId: string): void {
  void promise.catch((error) => {
    console.error('[clickflow] background run crashed', error);
    try {
      markBatchFailed(db.orm, {
        batchId,
        runId,
        durationMs: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    } catch (secondary) {
      console.error('[clickflow] failed to mark crashed batch', secondary);
    }
  });
}

export function startExcelRunBackground(db: AppDb, batchId: string, options?: RunOptions): RunRow {
  const run = beginRun(db.orm, batchId);
  launchInBackground(
    executeExcelRun(db, { batchId, runId: run.id, mode: run.runMode, options }),
    db,
    batchId,
    run.id,
  );
  return run;
}

export function startInvoiceRunBackground(db: AppDb, batchId: string, options?: RunOptions): RunRow {
  const run = beginRun(db.orm, batchId);
  launchInBackground(
    executeInvoiceRun(db, { batchId, runId: run.id, mode: run.runMode, options }),
    db,
    batchId,
    run.id,
  );
  return run;
}

export type { FormDriverFactory, InvoiceDriverFactory };
