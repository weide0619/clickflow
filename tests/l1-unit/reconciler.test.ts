import { describe, expect, it } from 'vitest';
import {
  buildExcelReconciliationReport,
  buildInvoiceReconciliationReport,
  reportToSummaryRows,
} from '@/core/reconciler';
import type { FormRowInput, PortalRecord } from '@/core/types';

function rows(n: number): FormRowInput[] {
  return Array.from({ length: n }, (_, index) => ({
    businessKey: `ORD-2026-${String(index + 1).padStart(4, '0')}`,
    customerName: `Customer ${index + 1}`,
    amount: '100.00',
    notes: '',
    sourceRow: index + 2,
  }));
}

function remoteFor(inputRows: FormRowInput[], overrides: Array<{ key: string; count: number }> = []): PortalRecord[] {
  const records: PortalRecord[] = [];
  let id = 0;
  for (const row of inputRows) {
    const override = overrides.find((item) => item.key === row.businessKey);
    const count = override ? override.count : 1;
    for (let index = 0; index < count; index += 1) {
      id += 1;
      records.push({
        id,
        receiptId: `RCP-${String(id).padStart(4, '0')}`,
        businessKey: row.businessKey,
        customerName: row.customerName,
        amount: row.amount,
        createdAt: 1_700_000_000_000 + id,
      });
    }
  }
  return records;
}

describe('excel reconciliation report', () => {
  it('reports a fully reconciled batch with zero duplicates and zero missing rows', () => {
    const inputRows = rows(30);
    const report = buildExcelReconciliationReport({
      batchId: 'b1',
      runId: 'r2',
      inputRows,
      batchItems: inputRows.map((row) => ({
        businessKey: row.businessKey,
        status: 'SUCCESS',
        remoteReceiptId: `RCP-${row.businessKey.slice(-4)}`,
        payloadJson: '{}',
      })),
      remoteRecords: remoteFor(inputRows),
      reconciledKeys: ['ORD-2026-0018'],
      faultsInjected: 1,
      elapsedMs: 1234,
      now: 1_700_000_000_000,
    });
    expect(report).toMatchObject({
      scenario_id: 'excel-to-form',
      input_count: 30,
      remote_written_count: 30,
      duplicate_count: 0,
      missing_count: 0,
      faults_injected: 1,
      reconciled_from_unknown: 1,
      elapsed_ms: 1234,
      complete: true,
    });
    expect(reportToSummaryRows(report).map((row) => row.key)).toEqual([
      'input_count',
      'remote_written_count',
      'duplicate_count',
      'missing_count',
      'faults_injected',
      'reconciled_from_unknown',
      'elapsed_ms',
    ]);
  });

  it('counts partial progress after the initial UNKNOWN halt (18 written, 12 missing)', () => {
    const inputRows = rows(30);
    const partialRemote = remoteFor(inputRows.slice(0, 18));
    const report = buildExcelReconciliationReport({
      batchId: 'b1',
      runId: 'r1',
      inputRows,
      batchItems: inputRows.map((row, index) => ({
        businessKey: row.businessKey,
        status: index < 17 ? 'SUCCESS' : index === 17 ? 'UNKNOWN' : 'PENDING',
        remoteReceiptId: null,
        payloadJson: '{}',
      })),
      remoteRecords: partialRemote,
      reconciledKeys: [],
      faultsInjected: 1,
      elapsedMs: 500,
    });
    expect(report).toMatchObject({
      input_count: 30,
      remote_written_count: 18,
      duplicate_count: 0,
      missing_count: 12,
      faults_injected: 1,
      reconciled_from_unknown: 0,
      complete: false,
    });
  });

  it('detects duplicate remote writes and ignores remote records outside this input', () => {
    const inputRows = rows(3);
    const records = remoteFor(inputRows, [{ key: 'ORD-2026-0002', count: 2 }]);
    records.push({
      id: 999,
      receiptId: 'RCP-0999',
      businessKey: 'ORD-OTHER-BATCH',
      customerName: 'Other',
      amount: '1.00',
      createdAt: 1,
    });
    const report = buildExcelReconciliationReport({
      batchId: 'b1',
      runId: 'r1',
      inputRows,
      batchItems: inputRows.map((row) => ({ businessKey: row.businessKey, status: 'SUCCESS', remoteReceiptId: null, payloadJson: '{}' })),
      remoteRecords: records,
      reconciledKeys: ['ORD-UNKNOWN-KEY'],
      faultsInjected: 0,
      elapsedMs: 1,
    });
    expect(report).toMatchObject({
      input_count: 3,
      remote_written_count: 3,
      duplicate_count: 1,
      missing_count: 0,
      reconciled_from_unknown: 0,
      complete: false,
    });
    expect(report.details).toMatchObject({ remote_record_total: 4 });
  });
});

describe('invoice reconciliation report', () => {
  const invoiceNos = ['INV-2026-001', 'INV-2026-002', 'INV-2026-003'];

  it('requires an archived file, matching sha256 and exactly one download per invoice', () => {
    const items = invoiceNos.map((invoiceNo) => ({
      businessKey: invoiceNo,
      status: 'SUCCESS',
      remoteReceiptId: invoiceNo,
      payloadJson: JSON.stringify({ invoiceNo, filePath: `invoices/${invoiceNo}.pdf`, sha256: 'abc' }),
    }));
    const report = buildInvoiceReconciliationReport({
      batchId: 'b',
      runId: 'r',
      invoiceNos,
      batchItems: items,
      downloadCounts: { 'INV-2026-001': 1, 'INV-2026-002': 1, 'INV-2026-003': 1 },
      skippedExisting: ['INV-2026-001', 'INV-2026-002', 'INV-2026-003'],
      faultsInjected: 1,
      elapsedMs: 900,
    });
    expect(report).toMatchObject({
      input_count: 3,
      remote_written_count: 3,
      duplicate_count: 0,
      missing_count: 0,
      faults_injected: 1,
      complete: true,
      details: { skipped_existing: 3 },
    });
  });

  it('flags duplicate downloads and missing invoices', () => {
    const items = invoiceNos.map((invoiceNo, index) => ({
      businessKey: invoiceNo,
      status: index === 2 ? 'PENDING' : 'SUCCESS',
      remoteReceiptId: index === 2 ? null : invoiceNo,
      payloadJson: index === 2 ? '{}' : JSON.stringify({ invoiceNo, filePath: `invoices/${invoiceNo}.pdf`, sha256: 'abc' }),
    }));
    const report = buildInvoiceReconciliationReport({
      batchId: 'b',
      runId: 'r',
      invoiceNos,
      batchItems: items,
      downloadCounts: { 'INV-2026-001': 2, 'INV-2026-002': 1 },
      skippedExisting: [],
      faultsInjected: 0,
      elapsedMs: 100,
    });
    expect(report).toMatchObject({
      input_count: 3,
      remote_written_count: 2,
      duplicate_count: 1,
      missing_count: 1,
      complete: false,
    });
  });
});
