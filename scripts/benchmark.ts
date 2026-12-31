import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createPortalServer } from '../mock-portal/server';
import { createDb, migrateDatabase } from '../src/db/client';
import { parseFormWorkbook } from '../src/engine/excel';
import { PortalClient } from '../src/engine/portal-client';
import { buildExcelBatch, buildInvoiceBatch, executeExcelRun, executeInvoiceRun } from '../src/engine/runner';
import { beginRun, getBatch } from '../src/engine/store';

/**
 * Reproducible end-to-end benchmark using the real Playwright drivers and the
 * bundled mock portal (started in-process on an ephemeral port). No mocked
 * timings: every number below is measured on this machine during this run.
 */
async function main() {
  const root = process.cwd();
  const dbPath = path.join(root, 'data', 'benchmark.db');
  const portalDbPath = path.join(root, 'data', 'benchmark-portal.db');
  const artifactDir = path.join(root, 'data', 'benchmark-artifacts');

  for (const suffix of ['', '-wal', '-shm']) {
    for (const target of [`${dbPath}${suffix}`, `${portalDbPath}${suffix}`]) {
      if (fs.existsSync(target)) fs.rmSync(target);
    }
  }
  if (fs.existsSync(artifactDir)) fs.rmSync(artifactDir, { recursive: true, force: true });
  process.env.CLICKFLOW_ARTIFACT_DIR = artifactDir;
  process.env.CLICKFLOW_HEADLESS = '1';

  const db = createDb(dbPath);
  migrateDatabase(db);
  const portal = createPortalServer({ port: 0, dbPath: portalDbPath });
  await new Promise<void>((resolve) => portal.server.listen(0, '127.0.0.1', resolve));
  const port = (portal.server.address() as AddressInfo).port;
  const portalUrl = `http://127.0.0.1:${port}`;
  const portalClient = new PortalClient(portalUrl);
  const options = { portalUrl, portalClient, headless: true, channel: process.env.PLAYWRIGHT_CHANNEL?.trim() || 'chrome' };

  try {
    // ---------- Scenario 1: Excel-to-Form chaos + reconciliation recovery ----------
    await portalClient.resetAll();
    await portalClient.setFaults({ dropResponseAfterWriteAtKey: 'ORD-2026-0018' });
    const rows = await parseFormWorkbook(path.join(root, 'demo-data', 'form_batch_30rows.xlsx'));
    const excelBatch = buildExcelBatch(db, rows, 'demo-data/form_batch_30rows.xlsx');
    const excelRun1 = beginRun(db.orm, excelBatch.id);
    const excelT0 = performance.now();
    const excelInitialReport = await executeExcelRun(db, {
      batchId: excelBatch.id,
      runId: excelRun1.id,
      mode: excelRun1.runMode,
      options,
    });
    const excelInitialMs = Math.round(performance.now() - excelT0);

    await portalClient.resetFaults();
    const excelRun2 = beginRun(db.orm, excelBatch.id);
    const excelT1 = performance.now();
    const excelFinalReport = await executeExcelRun(db, {
      batchId: excelBatch.id,
      runId: excelRun2.id,
      mode: excelRun2.runMode,
      options,
    });
    const excelRecoveryMs = Math.round(performance.now() - excelT1);
    const excelFinalStatus = getBatch(db.orm, excelBatch.id)?.status;

    // ---------- Scenario 2: Invoice collector page-2 timeout + resume ----------
    await portalClient.resetAll();
    await portalClient.setFaults({ invoiceFailPage: 2 });
    const invoices = await portalClient.listInvoices();
    const invoiceBatch = buildInvoiceBatch(db, invoices, 'mock-portal:/invoices (18 invoices, 3 pages)');
    const invoiceRun1 = beginRun(db.orm, invoiceBatch.id);
    const invoiceT0 = performance.now();
    const invoiceInitialReport = await executeInvoiceRun(db, {
      batchId: invoiceBatch.id,
      runId: invoiceRun1.id,
      mode: invoiceRun1.runMode,
      options,
    });
    const invoiceInitialMs = Math.round(performance.now() - invoiceT0);

    await portalClient.resetFaults();
    const invoiceRun2 = beginRun(db.orm, invoiceBatch.id);
    const invoiceT1 = performance.now();
    const invoiceFinalReport = await executeInvoiceRun(db, {
      batchId: invoiceBatch.id,
      runId: invoiceRun2.id,
      mode: invoiceRun2.runMode,
      options,
    });
    const invoiceRecoveryMs = Math.round(performance.now() - invoiceT1);
    const invoiceFinalStatus = getBatch(db.orm, invoiceBatch.id)?.status;

    const hardware = {
      cpu: os.cpus()[0]?.model?.trim() ?? 'unknown',
      cpuCores: os.cpus().length,
      totalMemoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      node: process.version,
      browserChannel: options.channel,
    };

    const result = {
      generatedAt: new Date().toISOString(),
      hardware,
      excelToForm: {
        batchId: excelBatch.id,
        finalStatus: excelFinalStatus,
        initialMs: excelInitialMs,
        recoveryMs: excelRecoveryMs,
        totalMs: excelInitialMs + excelRecoveryMs,
        initial: {
          status: portalInitialStatus(excelInitialReport.complete),
          written: excelInitialReport.remote_written_count,
          missing: excelInitialReport.missing_count,
          duplicate: excelInitialReport.duplicate_count,
        },
        final: {
          input: excelFinalReport.input_count,
          written: excelFinalReport.remote_written_count,
          duplicate: excelFinalReport.duplicate_count,
          missing: excelFinalReport.missing_count,
          faultsInjected: excelFinalReport.faults_injected,
          reconciledFromUnknown: excelFinalReport.reconciled_from_unknown,
          complete: excelFinalReport.complete,
        },
      },
      invoiceCollector: {
        batchId: invoiceBatch.id,
        finalStatus: invoiceFinalStatus,
        initialMs: invoiceInitialMs,
        recoveryMs: invoiceRecoveryMs,
        totalMs: invoiceInitialMs + invoiceRecoveryMs,
        initial: {
          downloaded: invoiceInitialReport.remote_written_count,
          missing: invoiceInitialReport.missing_count,
        },
        final: {
          input: invoiceFinalReport.input_count,
          downloaded: invoiceFinalReport.remote_written_count,
          duplicate: invoiceFinalReport.duplicate_count,
          missing: invoiceFinalReport.missing_count,
          faultsInjected: invoiceFinalReport.faults_injected,
          complete: invoiceFinalReport.complete,
        },
      },
    };

    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'benchmark-result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');

    console.log('=== ClickFlow benchmark (real Playwright + mock portal, measured) ===');
    console.log(`Hardware: ${hardware.cpu} · ${hardware.cpuCores} cores · ${hardware.totalMemoryGb} GB RAM · ${hardware.platform} · Node ${hardware.node} · browser=${hardware.browserChannel}`);
    console.log(
      `Excel-to-Form (30 rows, drop@18 + reconcile): initial=${excelInitialMs}ms recovery=${excelRecoveryMs}ms total=${excelInitialMs + excelRecoveryMs}ms · status=${excelFinalStatus} · ${excelFinalReport.input_count}/${excelFinalReport.remote_written_count} written · dup=${excelFinalReport.duplicate_count} · missing=${excelFinalReport.missing_count} · faults=${excelFinalReport.faults_injected} · reconciled=${excelFinalReport.reconciled_from_unknown}`,
    );
    console.log(
      `Invoice Collector (18 PDFs, timeout@page2 + resume): initial=${invoiceInitialMs}ms recovery=${invoiceRecoveryMs}ms total=${invoiceInitialMs + invoiceRecoveryMs}ms · status=${invoiceFinalStatus} · ${invoiceFinalReport.remote_written_count}/${invoiceFinalReport.input_count} archived · dup=${invoiceFinalReport.duplicate_count} · missing=${invoiceFinalReport.missing_count}`,
    );
    console.log(`Wrote docs/benchmark-result.json`);

    if (
      excelFinalStatus !== 'COMPLETED' ||
      !excelFinalReport.complete ||
      excelFinalReport.duplicate_count !== 0 ||
      excelFinalReport.reconciled_from_unknown !== 1 ||
      invoiceFinalStatus !== 'COMPLETED' ||
      !invoiceFinalReport.complete ||
      invoiceFinalReport.duplicate_count !== 0
    ) {
      process.exitCode = 1;
    }
  } finally {
    await portal.close();
    db.close();
  }
}

function portalInitialStatus(complete: boolean): string {
  return complete ? 'COMPLETED' : 'NEEDS_RECOVERY';
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
