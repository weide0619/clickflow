import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '@/core/errors';
import { normalizeFaults } from '@/core/faults';
import { PortalClient } from '@/engine/portal-client';
import { ExcelValidationError, parseFormWorkbook } from '@/engine/excel';
import {
  buildExcelBatch,
  buildInvoiceBatch,
  startExcelRunBackground,
  startInvoiceRunBackground,
} from '@/engine/runner';
import { listRecentBatches } from '@/engine/store';
import { getDb } from '@/db/runtime';
import { errorResponse, jsonResponse, parseBody, readJson } from '@/lib/http';
import { startBatchSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    return jsonResponse({ batches: listRecentBatches(db.orm, 25) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = parseBody(startBatchSchema, await readJson(request));
    let faults;
    try {
      faults = normalizeFaults(body.faults ?? {});
    } catch (error) {
      throw new AppError('VALIDATION_ERROR', 422, error instanceof Error ? error.message : 'Invalid faults');
    }

    const db = getDb();
    const portal = new PortalClient();
    if (!(await portal.health())) {
      throw new AppError('PORTAL_UNAVAILABLE', 502, 'Mock portal is not reachable. Start it with `npm run dev:portal`.');
    }

    // Each new batch starts against a clean remote portal so reconciliation
    // counts reflect this batch only.
    await portal.resetAll();
    await portal.setFaults(faults);

    let batch;
    if (body.scenarioId === 'excel-to-form') {
      const workbookPath = path.join(process.cwd(), 'demo-data', 'form_batch_30rows.xlsx');
      let rows;
      try {
        rows = await parseFormWorkbook(workbookPath);
      } catch (error) {
        if (error instanceof ExcelValidationError) {
          throw new AppError('EXCEL_VALIDATION_FAILED', 422, error.message, { issues: error.issues });
        }
        throw error;
      }
      batch = buildExcelBatch(db, rows, 'demo-data/form_batch_30rows.xlsx');
    } else {
      let invoices;
      try {
        invoices = await portal.listInvoices();
      } catch (error) {
        throw new AppError('PORTAL_UNAVAILABLE', 502, `Could not read invoice catalog: ${error instanceof Error ? error.message : String(error)}`);
      }
      batch = buildInvoiceBatch(db, invoices, 'mock-portal:/invoices (18 invoices, 3 pages)');
    }

    const runOptions = { headless: body.headless ?? true };
    const run =
      body.scenarioId === 'excel-to-form'
        ? startExcelRunBackground(db, batch.id, runOptions)
        : startInvoiceRunBackground(db, batch.id, runOptions);

    return jsonResponse({ batchId: batch.id, runId: run.id, batch, faults }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
