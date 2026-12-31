import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FormRowInput } from '@/core/types';
import { artifactsRoot } from '@/db/runtime';
import {
  InvoicePageTimeoutError,
  type FormDriver,
  type FormSubmitResult,
  type InvoiceDriver,
} from '@/engine/drivers';
import { PortalClient } from '@/engine/portal-client';
import {
  buildExcelBatch,
  buildInvoiceBatch,
  executeExcelRun,
  executeInvoiceRun,
} from '@/engine/runner';
import {
  beginRun,
  countFaultEvents,
  getBatch,
  listBatchItems,
  listRunItemsForRun,
} from '@/engine/store';
import { createPortalServer, type PortalServerHandle } from '../../mock-portal/server';
import { findInvoice, generateInvoicePdf, INVOICES } from '../../mock-portal/invoices';
import type { PortalDatabase } from '../../mock-portal/db';
import { createTestDb, type TestContext } from '../helpers/test-db';

let ctx: TestContext;
let portal: PortalServerHandle;
let portalUrl: string;
let portalClient: PortalClient;
let previousArtifactDir: string | undefined;

async function startPortal(): Promise<void> {
  portal = createPortalServer({ port: 0, dbPath: path.join(ctx.dir, 'portal.db') });
  await new Promise<void>((resolve) => portal.server.listen(0, '127.0.0.1', resolve));
  const address = portal.server.address() as AddressInfo;
  portalUrl = `http://127.0.0.1:${address.port}`;
  portalClient = new PortalClient(portalUrl);
}

beforeEach(async () => {
  ctx = createTestDb();
  previousArtifactDir = process.env.CLICKFLOW_ARTIFACT_DIR;
  process.env.CLICKFLOW_ARTIFACT_DIR = path.join(ctx.dir, 'artifacts');
  await startPortal();
});

afterEach(async () => {
  await portal.close();
  ctx.cleanup();
  if (previousArtifactDir === undefined) delete process.env.CLICKFLOW_ARTIFACT_DIR;
  else process.env.CLICKFLOW_ARTIFACT_DIR = previousArtifactDir;
});

function makeRows(count: number): FormRowInput[] {
  return Array.from({ length: count }, (_, index) => ({
    businessKey: `ORD-2026-${String(index + 1).padStart(4, '0')}`,
    customerName: `Customer ${index + 1}`,
    amount: '125.00',
    notes: `row ${index + 1}`,
    sourceRow: index + 2,
  }));
}

class FakeFormDriver implements FormDriver {
  submitted: string[] = [];
  opened = false;
  closed = false;

  constructor(
    private readonly portalDb: PortalDatabase,
    private readonly options: { dropAt?: string; ambiguousNoWriteAt?: string; fail5xxAt?: string } = {},
  ) {}

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  async submit(row: FormRowInput): Promise<FormSubmitResult> {
    this.submitted.push(row.businessKey);
    if (this.options.fail5xxAt === row.businessKey) {
      return { outcome: 'REMOTE_5XX', error: 'HTTP 500 SIMULATED_FAIL_BEFORE_WRITE' };
    }
    if (this.options.ambiguousNoWriteAt === row.businessKey) {
      return { outcome: 'AMBIGUOUS', error: 'Connection reset before request reached portal' };
    }
    const record = this.portalDb.createRecord({
      businessKey: row.businessKey,
      customerName: row.customerName,
      amount: row.amount,
      notes: row.notes,
      outcome: this.options.dropAt === row.businessKey ? 'DROPPED_AFTER_WRITE' : 'WRITTEN',
    });
    if (this.options.dropAt === row.businessKey) {
      return { outcome: 'AMBIGUOUS', error: 'No response within 4000ms after submit', screenshotPath: 'screenshots/fake.png' };
    }
    return { outcome: 'SUCCESS', receiptId: record.receiptId, remoteRecordId: record.id };
  }
}

describe('excel-to-form UNKNOWN recovery', () => {
  it('halts on UNKNOWN, reconciles the existing remote record on recovery without a duplicate POST, then continues', async () => {
    const batch = buildExcelBatch(ctx.db, makeRows(5), 'unit-test');
    const driver1 = new FakeFormDriver(portal.db, { dropAt: 'ORD-2026-0003' });
    const run1 = beginRun(ctx.db.orm, batch.id);
    const report1 = await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run1.id,
      mode: run1.runMode,
      options: { portalClient, formDriverFactory: () => driver1 },
    });

    expect(driver1.opened).toBe(true);
    expect(driver1.closed).toBe(true);
    expect(driver1.submitted).toEqual(['ORD-2026-0001', 'ORD-2026-0002', 'ORD-2026-0003']);
    expect(getBatch(ctx.db.orm, batch.id)?.status).toBe('NEEDS_RECOVERY');
    let items = listBatchItems(ctx.db.orm, batch.id);
    expect(items.map((item) => `${item.businessKey}:${item.status}`)).toEqual([
      'ORD-2026-0001:SUCCESS',
      'ORD-2026-0002:SUCCESS',
      'ORD-2026-0003:UNKNOWN',
      'ORD-2026-0004:PENDING',
      'ORD-2026-0005:PENDING',
    ]);
    expect(report1).toMatchObject({
      input_count: 5,
      remote_written_count: 3,
      duplicate_count: 0,
      missing_count: 2,
      faults_injected: 1,
      reconciled_from_unknown: 0,
      complete: false,
    });
    const remoteRecord = portal.db.findByBusinessKey('ORD-2026-0003')[0]!;
    expect(remoteRecord.receiptId).toBe('RCP-0003');
    expect(portal.db.findByBusinessKey('ORD-2026-0003')).toHaveLength(1);

    const driver2 = new FakeFormDriver(portal.db);
    const run2 = beginRun(ctx.db.orm, batch.id);
    expect(run2.runMode).toBe('RECOVERY');
    const report2 = await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run2.id,
      mode: run2.runMode,
      options: { portalClient, formDriverFactory: () => driver2 },
    });

    // Critical: recovery never re-submits rows 1-3; row 3 is reconciled via GET, rows 4-5 are submitted.
    expect(driver2.submitted).toEqual(['ORD-2026-0004', 'ORD-2026-0005']);
    expect(portal.db.findByBusinessKey('ORD-2026-0003')).toHaveLength(1);
    expect(portal.db.listAttempts().filter((attempt) => attempt.businessKey === 'ORD-2026-0003')).toHaveLength(1);

    items = listBatchItems(ctx.db.orm, batch.id);
    expect(items.every((item) => item.status === 'SUCCESS')).toBe(true);
    const reconciled = items.find((item) => item.businessKey === 'ORD-2026-0003')!;
    expect(reconciled.remoteReceiptId).toBe(remoteRecord.receiptId);
    expect(JSON.parse(reconciled.payloadJson)).toMatchObject({ reconciled: true, receiptId: remoteRecord.receiptId });

    const run2Actions = listRunItemsForRun(ctx.db.orm, run2.id).map((row) => `${row.businessKey}:${row.actionTaken}`);
    expect(run2Actions).toEqual([
      'ORD-2026-0001:SKIPPED_DONE',
      'ORD-2026-0002:SKIPPED_DONE',
      'ORD-2026-0003:RECONCILED_EXISTING',
      'ORD-2026-0004:SUBMITTED',
      'ORD-2026-0005:SUBMITTED',
    ]);
    expect(report2).toMatchObject({
      input_count: 5,
      remote_written_count: 5,
      duplicate_count: 0,
      missing_count: 0,
      faults_injected: 1,
      reconciled_from_unknown: 1,
      complete: true,
    });
    expect(getBatch(ctx.db.orm, batch.id)?.status).toBe('COMPLETED');
    expect(countFaultEvents(ctx.db.orm, batch.id)).toBe(1);

    // form_batch_result.xlsx is written with final status and receipts.
    const resultPath = path.join(artifactsRoot(), batch.id, 'form_batch_result.xlsx');
    expect(fs.existsSync(resultPath)).toBe(true);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(resultPath);
    const sheet = workbook.getWorksheet('Batch Result')!;
    expect(sheet.rowCount).toBe(6);
    const row3 = sheet.getRow(4);
    expect(row3.getCell(1).value).toBe('ORD-2026-0003');
    expect(row3.getCell(5).value).toBe('SUCCESS');
    expect(row3.getCell(6).value).toBe(remoteRecord.receiptId);
    expect(row3.getCell(8).value).toBe('YES');
  });

  it('resubmits UNKNOWN only after the reconciler proves the remote record is absent', async () => {
    const batch = buildExcelBatch(ctx.db, makeRows(2), 'unit-test');
    const driver1 = new FakeFormDriver(portal.db, { ambiguousNoWriteAt: 'ORD-2026-0002' });
    const run1 = beginRun(ctx.db.orm, batch.id);
    await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run1.id,
      mode: run1.runMode,
      options: { portalClient, formDriverFactory: () => driver1 },
    });
    expect(listBatchItems(ctx.db.orm, batch.id).map((item) => item.status)).toEqual(['SUCCESS', 'UNKNOWN']);
    expect(portal.db.findByBusinessKey('ORD-2026-0002')).toHaveLength(0);

    const driver2 = new FakeFormDriver(portal.db);
    const run2 = beginRun(ctx.db.orm, batch.id);
    const report2 = await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run2.id,
      mode: run2.runMode,
      options: { portalClient, formDriverFactory: () => driver2 },
    });
    expect(driver2.submitted).toEqual(['ORD-2026-0002']);
    expect(report2).toMatchObject({ remote_written_count: 2, duplicate_count: 0, missing_count: 0, complete: true });
    expect(listRunItemsForRun(ctx.db.orm, run2.id).map((row) => `${row.businessKey}:${row.actionTaken}`)).toEqual([
      'ORD-2026-0001:SKIPPED_DONE',
      'ORD-2026-0002:SUBMITTED',
    ]);
  });

  it('marks a confirmed 5xx as FAILED, continues the run, and retries only FAILED rows on recovery', async () => {
    const batch = buildExcelBatch(ctx.db, makeRows(4), 'unit-test');
    const driver1 = new FakeFormDriver(portal.db, { fail5xxAt: 'ORD-2026-0002' });
    const run1 = beginRun(ctx.db.orm, batch.id);
    const report1 = await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run1.id,
      mode: run1.runMode,
      options: { portalClient, formDriverFactory: () => driver1 },
    });
    expect(driver1.submitted).toEqual(['ORD-2026-0001', 'ORD-2026-0002', 'ORD-2026-0003', 'ORD-2026-0004']);
    expect(listBatchItems(ctx.db.orm, batch.id).map((item) => item.status)).toEqual([
      'SUCCESS',
      'FAILED',
      'SUCCESS',
      'SUCCESS',
    ]);
    expect(getBatch(ctx.db.orm, batch.id)?.status).toBe('NEEDS_RECOVERY');
    expect(report1).toMatchObject({
      input_count: 4,
      remote_written_count: 3,
      missing_count: 1,
      duplicate_count: 0,
      faults_injected: 1,
      reconciled_from_unknown: 0,
      complete: false,
    });
    expect(portal.db.findByBusinessKey('ORD-2026-0002')).toHaveLength(0);

    const driver2 = new FakeFormDriver(portal.db);
    const run2 = beginRun(ctx.db.orm, batch.id);
    const report2 = await executeExcelRun(ctx.db, {
      batchId: batch.id,
      runId: run2.id,
      mode: run2.runMode,
      options: { portalClient, formDriverFactory: () => driver2 },
    });
    expect(driver2.submitted).toEqual(['ORD-2026-0002']);
    expect(report2).toMatchObject({
      input_count: 4,
      remote_written_count: 4,
      duplicate_count: 0,
      missing_count: 0,
      faults_injected: 1,
      reconciled_from_unknown: 0,
      complete: true,
    });
    expect(listBatchItems(ctx.db.orm, batch.id).every((item) => item.status === 'SUCCESS')).toBe(true);
  });
});

class FakeInvoiceDriver implements InvoiceDriver {
  loadedPages: number[] = [];
  downloaded: string[] = [];

  constructor(
    private readonly portalDb: PortalDatabase,
    private failPage: number | null,
  ) {}

  async open(): Promise<void> {}

  async close(): Promise<void> {}

  async loadPage(page: number): Promise<string[]> {
    this.loadedPages.push(page);
    if (this.failPage === page) throw new InvoicePageTimeoutError(page, `Invoice Center page ${page} timed out`);
    return INVOICES.filter((invoice) => invoice.page === page).map((invoice) => invoice.invoiceNo);
  }

  async downloadInvoice(invoiceNo: string): Promise<Buffer> {
    this.downloaded.push(invoiceNo);
    const meta = findInvoice(invoiceNo);
    if (!meta) throw new Error(`Unknown invoice ${invoiceNo}`);
    const pdf = await generateInvoicePdf(meta);
    this.portalDb.logDownload(invoiceNo);
    return Buffer.from(pdf);
  }
}

describe('invoice collector resume', () => {
  it('stops on page 2 timeout, skips page 1 on recovery, and archives 18 verified PDFs with zero re-downloads', async () => {
    const invoices = await portalClient.listInvoices();
    expect(invoices).toHaveLength(18);
    const batch = buildInvoiceBatch(ctx.db, invoices, 'unit-test');
    expect(batch.totalItems).toBe(18);

    const driver1 = new FakeInvoiceDriver(portal.db, 2);
    const run1 = beginRun(ctx.db.orm, batch.id);
    const report1 = await executeInvoiceRun(ctx.db, {
      batchId: batch.id,
      runId: run1.id,
      mode: run1.runMode,
      options: { portalClient, invoiceDriverFactory: () => driver1 },
    });
    expect(driver1.loadedPages).toEqual([1, 2]);
    expect(driver1.downloaded).toHaveLength(6);
    expect(getBatch(ctx.db.orm, batch.id)?.status).toBe('NEEDS_RECOVERY');
    const itemsAfterFirst = listBatchItems(ctx.db.orm, batch.id);
    expect(itemsAfterFirst.filter((item) => item.status === 'SUCCESS')).toHaveLength(6);
    expect(itemsAfterFirst.filter((item) => item.status === 'PENDING')).toHaveLength(12);
    expect(report1).toMatchObject({
      input_count: 18,
      remote_written_count: 6,
      duplicate_count: 0,
      missing_count: 12,
      faults_injected: 1,
      complete: false,
    });
    const countsAfterFirst = await portalClient.getDownloadCounts();
    expect(Object.keys(countsAfterFirst)).toHaveLength(6);
    expect(Object.values(countsAfterFirst).every((count) => count === 1)).toBe(true);

    const driver2 = new FakeInvoiceDriver(portal.db, null);
    const run2 = beginRun(ctx.db.orm, batch.id);
    expect(run2.runMode).toBe('RECOVERY');
    const report2 = await executeInvoiceRun(ctx.db, {
      batchId: batch.id,
      runId: run2.id,
      mode: run2.runMode,
      options: { portalClient, invoiceDriverFactory: () => driver2 },
    });

    // Page 1 is never loaded or downloaded again.
    expect(driver2.loadedPages).toEqual([2, 3]);
    expect(driver2.downloaded).toHaveLength(12);
    expect(driver2.downloaded).not.toContain('INV-2026-001');

    const finalItems = listBatchItems(ctx.db.orm, batch.id);
    expect(finalItems.every((item) => item.status === 'SUCCESS')).toBe(true);
    for (const item of finalItems) {
      const payload = JSON.parse(item.payloadJson) as { filePath: string; sha256: string; bytes: number };
      const abs = path.join(artifactsRoot(), batch.id, payload.filePath);
      expect(fs.existsSync(abs)).toBe(true);
      const bytes = fs.readFileSync(abs);
      expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(payload.bytes).toBe(bytes.length);
    }

    const counts = await portalClient.getDownloadCounts();
    expect(Object.keys(counts)).toHaveLength(18);
    expect(Object.values(counts).every((count) => count === 1)).toBe(true);
    const run2Items = listRunItemsForRun(ctx.db.orm, run2.id);
    expect(run2Items.filter((row) => row.actionTaken === 'SKIPPED_DONE')).toHaveLength(6);
    expect(run2Items.filter((row) => row.actionTaken === 'DOWNLOADED')).toHaveLength(12);
    expect(report2).toMatchObject({
      input_count: 18,
      remote_written_count: 18,
      duplicate_count: 0,
      missing_count: 0,
      faults_injected: 1,
      complete: true,
      details: { skipped_existing: 6 },
    });
    expect(getBatch(ctx.db.orm, batch.id)?.status).toBe('COMPLETED');
  });
});
