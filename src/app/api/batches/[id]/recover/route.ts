import { PortalClient } from '@/engine/portal-client';
import { startExcelRunBackground, startInvoiceRunBackground } from '@/engine/runner';
import { requireBatch } from '@/engine/store';
import { getDb } from '@/db/runtime';
import { errorResponse, jsonResponse, parseBody, readJson } from '@/lib/http';
import { recoverBatchSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = parseBody(recoverBatchSchema, await readJson(request));
    const db = getDb();
    const batch = requireBatch(db.orm, id);

    // Clear injected faults before a recovery run, then claim the batch.
    const portal = new PortalClient();
    if (!(await portal.health())) {
      return jsonResponse({ error: { code: 'PORTAL_UNAVAILABLE', message: 'Mock portal is not reachable' } }, 502);
    }
    await portal.resetFaults();

    const options = { headless: body.headless ?? true };
    const run =
      batch.scenarioId === 'excel-to-form'
        ? startExcelRunBackground(db, id, options)
        : startInvoiceRunBackground(db, id, options);

    return jsonResponse({ batchId: id, runId: run.id, runMode: run.runMode }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
