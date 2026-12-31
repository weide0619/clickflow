import type {
  FormItemPayload,
  FormRowInput,
  InvoiceItemPayload,
  PortalRecord,
  ReconciliationReport,
  ScenarioId,
} from './types';

export interface BatchItemLike {
  businessKey: string;
  status: string;
  remoteReceiptId: string | null;
  payloadJson: string;
}

function parsePayload<T>(payloadJson: string): T | null {
  try {
    return JSON.parse(payloadJson) as T;
  } catch {
    return null;
  }
}

/**
 * Reconciliation report is computed from three independent sources:
 *   1. the original input rows / invoice list,
 *   2. local batch_items state,
 *   3. the remote portal's actual records (fetched live, not trusted from cache).
 */
export function buildExcelReconciliationReport(input: {
  batchId: string;
  runId: string;
  inputRows: FormRowInput[];
  batchItems: BatchItemLike[];
  remoteRecords: PortalRecord[];
  reconciledKeys: string[];
  faultsInjected: number;
  elapsedMs: number;
  now?: number;
}): ReconciliationReport {
  const inputKeys = new Set(input.inputRows.map((row) => row.businessKey));
  const remoteByKey = new Map<string, number>();
  for (const record of input.remoteRecords) {
    if (!inputKeys.has(record.businessKey)) continue;
    remoteByKey.set(record.businessKey, (remoteByKey.get(record.businessKey) ?? 0) + 1);
  }

  let remoteWritten = 0;
  let duplicateCount = 0;
  let missingCount = 0;
  for (const key of inputKeys) {
    const count = remoteByKey.get(key) ?? 0;
    if (count >= 1) remoteWritten += 1;
    if (count === 0) missingCount += 1;
    if (count > 1) duplicateCount += count - 1;
  }

  const reconciledFromUnknown = new Set(
    input.reconciledKeys.filter((key) => inputKeys.has(key)),
  ).size;

  const statusCounts: Record<string, number> = {};
  for (const item of input.batchItems) {
    statusCounts[item.status] = (statusCounts[item.status] ?? 0) + 1;
  }

  return {
    scenario_id: 'excel-to-form',
    batch_id: input.batchId,
    run_id: input.runId,
    input_count: input.inputRows.length,
    remote_written_count: remoteWritten,
    duplicate_count: duplicateCount,
    missing_count: missingCount,
    faults_injected: input.faultsInjected,
    reconciled_from_unknown: reconciledFromUnknown,
    elapsed_ms: input.elapsedMs,
    generated_at: input.now ?? Date.now(),
    complete: missingCount === 0 && duplicateCount === 0 && remoteWritten === input.inputRows.length,
    details: {
      item_status_counts: statusCounts,
      remote_record_total: input.remoteRecords.filter((record) => inputKeys.has(record.businessKey)).length,
    },
  };
}

export function buildInvoiceReconciliationReport(input: {
  batchId: string;
  runId: string;
  invoiceNos: string[];
  batchItems: BatchItemLike[];
  downloadCounts: Record<string, number>;
  skippedExisting: string[];
  faultsInjected: number;
  elapsedMs: number;
  now?: number;
}): ReconciliationReport {
  const invoiceSet = new Set(input.invoiceNos);
  const itemByKey = new Map(input.batchItems.map((item) => [item.businessKey, item]));

  let downloaded = 0;
  let duplicateDownloads = 0;
  let missing = 0;

  for (const invoiceNo of invoiceSet) {
    const item = itemByKey.get(invoiceNo);
    const payload = item ? parsePayload<InvoiceItemPayload>(item.payloadJson) : null;
    const downloads = input.downloadCounts[invoiceNo] ?? 0;
    const successWithFile = item?.status === 'SUCCESS' && Boolean(payload?.filePath) && Boolean(payload?.sha256);
    if (successWithFile && downloads >= 1) downloaded += 1;
    else missing += 1;
    if (downloads > 1) duplicateDownloads += downloads - 1;
  }

  const skippedExisting = new Set(input.skippedExisting.filter((key) => invoiceSet.has(key))).size;
  const statusCounts: Record<string, number> = {};
  for (const item of input.batchItems) {
    statusCounts[item.status] = (statusCounts[item.status] ?? 0) + 1;
  }

  return {
    scenario_id: 'invoice-collector',
    batch_id: input.batchId,
    run_id: input.runId,
    input_count: invoiceSet.size,
    remote_written_count: downloaded,
    duplicate_count: duplicateDownloads,
    missing_count: missing,
    faults_injected: input.faultsInjected,
    reconciled_from_unknown: 0,
    elapsed_ms: input.elapsedMs,
    generated_at: input.now ?? Date.now(),
    complete: missing === 0 && duplicateDownloads === 0 && downloaded === invoiceSet.size,
    details: {
      item_status_counts: statusCounts,
      skipped_existing: skippedExisting,
    },
  };
}

/** Maps an internal report to the Level-1 kit's (key,status,reason) style rows for display/tests. */
export function reportToSummaryRows(report: ReconciliationReport): Array<{ key: string; value: string }> {
  return [
    { key: 'input_count', value: String(report.input_count) },
    { key: 'remote_written_count', value: String(report.remote_written_count) },
    { key: 'duplicate_count', value: String(report.duplicate_count) },
    { key: 'missing_count', value: String(report.missing_count) },
    { key: 'faults_injected', value: String(report.faults_injected) },
    { key: 'reconciled_from_unknown', value: String(report.reconciled_from_unknown) },
    { key: 'elapsed_ms', value: String(report.elapsed_ms) },
  ];
}

export function scenarioLabel(scenarioId: ScenarioId): string {
  return scenarioId === 'excel-to-form' ? 'Excel-to-Form Assistant' : 'Invoice Collector';
}

/** Unused payload helper kept for consumers that need the parsed form payload. */
export function parseFormPayload(payloadJson: string): FormItemPayload | null {
  return parsePayload<FormItemPayload>(payloadJson);
}
