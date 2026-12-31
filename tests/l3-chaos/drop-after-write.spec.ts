import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const PORTAL = 'http://127.0.0.1:4010';
const ARTIFACT_ROOT = path.join(process.cwd(), 'data', 'e2e-artifacts');

async function resetPortal(request: APIRequestContext): Promise<void> {
  const response = await request.post(`${PORTAL}/api/admin/reset`);
  expect(response.ok()).toBeTruthy();
}

async function getJson<T>(request: APIRequestContext, url: string): Promise<T> {
  const response = await request.get(url);
  expect(response.ok(), `GET ${url} failed with ${response.status()}`).toBeTruthy();
  return (await response.json()) as T;
}

interface BatchPoll {
  batch: { status: string };
  items: Array<{
    businessKey: string;
    status: string;
    remoteReceiptId: string | null;
    attempts: number;
    payloadJson: string;
    lastError: string | null;
  }>;
  latestReport: Record<string, unknown> | null;
}

async function pollBatch(
  request: APIRequestContext,
  batchId: string,
  doneStatuses: string[],
  timeoutMs = 45_000,
): Promise<BatchPoll> {
  const started = Date.now();
  let last: BatchPoll | null = null;
  while (Date.now() - started < timeoutMs) {
    last = await getJson<BatchPoll>(request, `/api/batches/${batchId}`);
    if (doneStatuses.includes(last.batch.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`Timed out waiting for batch ${batchId}; last state: ${JSON.stringify(last?.batch)}`);
}

function parsePayload(payloadJson: string): Record<string, unknown> {
  return JSON.parse(payloadJson) as Record<string, unknown>;
}

test('excel-to-form: drop after write at ORD-2026-0018 -> UNKNOWN -> reconcile without duplicate POST -> 30/30', async ({
  page,
  request,
}, testInfo) => {
  await resetPortal(request);
  await page.goto('/');
  await expect(page.getByTestId('scenario-excel')).toBeVisible();
  // Defaults: drop-response-after-write enabled at ORD-2026-0018, no other faults.
  await expect(page.getByTestId('excel-drop-enabled')).toBeChecked();
  await expect(page.getByTestId('excel-drop-key')).toHaveValue('ORD-2026-0018');
  await page.getByTestId('start-excel').click();
  await page.waitForURL(/\/batches\/[0-9a-f-]+$/);
  const batchId = page.url().split('/').pop()!;

  // Initial run must halt at row 18 with UNKNOWN and evidence.
  await expect(page.getByTestId('status-banner')).toContainText('Run halted safely — recovery required', { timeout: 45_000 });
  await expect(page.getByTestId('batch-header')).toContainText('Needs recovery');
  await expect(page.getByTestId('item-status-ORD-2026-0017')).toContainText('Success');
  await expect(page.getByTestId('item-status-ORD-2026-0018')).toContainText('UNKNOWN');
  await expect(page.getByTestId('item-status-ORD-2026-0019')).toContainText('Pending');
  await expect(page.getByTestId('item-status-ORD-2026-0030')).toContainText('Pending');
  await expect(page.getByTestId('report-status')).toContainText('Incomplete');
  await expect(page.getByTestId('report-input')).toHaveText('30');
  await expect(page.getByTestId('report-written')).toHaveText('18');
  await expect(page.getByTestId('report-duplicate')).toHaveText('0');
  await expect(page.getByTestId('report-missing')).toHaveText('12');
  await expect(page.getByTestId('report-faults')).toHaveText('1');
  await expect(page.getByTestId('report-reconciled')).toHaveText('0');

  // Evidence screenshot is served and actually renders.
  const evidenceImage = page.getByTestId('evidence-panel').locator('img').first();
  await expect(evidenceImage).toBeVisible();
  await expect
    .poll(async () => evidenceImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 10_000 })
    .toBe(true);
  await expect(page.getByTestId('run-log')).toContainText('UNKNOWN ORD-2026-0018');
  await expect(page.getByTestId('run-log')).toContainText('halting run (no blind retry)');
  await expect(page.getByTestId('fault-events')).toContainText('DROP_RESPONSE_AFTER_WRITE');

  // Portal actually committed row 18 before the response was lost, and only once.
  const initialRemote = await getJson<{ records: Array<{ businessKey: string; receiptId: string }>; count: number }>(
    request,
    `${PORTAL}/api/records`,
  );
  expect(initialRemote.count).toBe(18);
  const remote18Initial = initialRemote.records.filter((record) => record.businessKey === 'ORD-2026-0018');
  expect(remote18Initial).toHaveLength(1);
  expect(remote18Initial[0]?.receiptId).toBe('RCP-0018');
  const initialAttempts = await getJson<{ attempts: Array<{ businessKey: string; outcome: string; receiptId: string | null }> }>(
    request,
    `${PORTAL}/api/attempts`,
  );
  expect(initialAttempts.attempts.filter((attempt) => attempt.businessKey === 'ORD-2026-0018')).toHaveLength(1);
  expect(initialAttempts.attempts.find((attempt) => attempt.businessKey === 'ORD-2026-0018')?.outcome).toBe(
    'DROPPED_AFTER_WRITE',
  );

  await testInfo.attach('unknown-halted', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

  // Recovery: clears fault, skips 1-17, reconciles 18 from remote, submits 19-30.
  await page.getByTestId('recover-button').click();
  await expect(page.getByTestId('status-banner')).toContainText('Batch completed and reconciled', { timeout: 45_000 });
  await expect(page.getByTestId('report-status')).toContainText('Balanced');
  await expect(page.getByTestId('report-input')).toHaveText('30');
  await expect(page.getByTestId('report-written')).toHaveText('30');
  await expect(page.getByTestId('report-duplicate')).toHaveText('0');
  await expect(page.getByTestId('report-missing')).toHaveText('0');
  await expect(page.getByTestId('report-faults')).toHaveText('1');
  await expect(page.getByTestId('report-reconciled')).toHaveText('1');
  await expect(page.getByTestId('item-status-ORD-2026-0018')).toContainText('Success');
  await expect(page.getByTestId('item-row-ORD-2026-0018')).toContainText('RCP-0018');
  await expect(page.getByTestId('item-row-ORD-2026-0018')).toContainText('reconciled');
  await expect(page.getByTestId('run-log')).toContainText('RECONCILED ORD-2026-0018 → RCP-0018');
  await expect(page.getByTestId('run-log')).toContainText('zero duplicate POST');
  await expect(page.getByTestId('run-recovery')).toBeVisible();

  // Portal: 30 records, one per business key, row 18 was only ever POSTed once.
  const finalRemote = await getJson<{ records: Array<{ businessKey: string; receiptId: string }>; count: number }>(
    request,
    `${PORTAL}/api/records`,
  );
  expect(finalRemote.count).toBe(30);
  expect(new Set(finalRemote.records.map((record) => record.businessKey)).size).toBe(30);
  const remote18Final = finalRemote.records.filter((record) => record.businessKey === 'ORD-2026-0018');
  expect(remote18Final).toHaveLength(1);
  expect(remote18Final[0]?.receiptId).toBe('RCP-0018');
  const finalAttempts = await getJson<{ attempts: Array<{ businessKey: string; outcome: string }> }>(
    request,
    `${PORTAL}/api/attempts`,
  );
  expect(finalAttempts.attempts.filter((attempt) => attempt.businessKey === 'ORD-2026-0018')).toHaveLength(1);
  expect(finalAttempts.attempts.filter((attempt) => attempt.outcome === 'DROPPED_AFTER_WRITE')).toHaveLength(1);

  // form_batch_result.xlsx is downloadable and contains final status + receipts.
  const workbookResponse = await request.get(`/api/batches/${batchId}/result.xlsx`);
  expect(workbookResponse.status()).toBe(200);
  expect(workbookResponse.headers()['content-type']).toContain('spreadsheetml');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await workbookResponse.body()) as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.getWorksheet('Batch Result');
  expect(sheet).toBeTruthy();
  expect(sheet!.rowCount).toBe(31);
  const row18 = sheet!.getRow(19);
  expect(row18.getCell(1).value).toBe('ORD-2026-0018');
  expect(row18.getCell(5).value).toBe('SUCCESS');
  expect(row18.getCell(6).value).toBe('RCP-0018');
  expect(row18.getCell(8).value).toBe('YES');

  await testInfo.attach('reconciled-complete', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
});

test('invoice-collector: page 2 timeout -> recovery skips page 1, archives 18 verified PDFs with zero re-downloads', async ({
  page,
  request,
}, testInfo) => {
  await resetPortal(request);
  await page.goto('/');
  await expect(page.getByTestId('scenario-invoice')).toBeVisible();
  await expect(page.getByTestId('invoice-fail-enabled')).toBeChecked();
  await expect(page.getByTestId('invoice-fail-page')).toHaveValue('2');
  await page.getByTestId('start-invoice').click();
  await page.waitForURL(/\/batches\/[0-9a-f-]+$/);
  const batchId = page.url().split('/').pop()!;

  await expect(page.getByTestId('status-banner')).toContainText('Run halted safely — recovery required', { timeout: 45_000 });
  await expect(page.getByTestId('item-status-INV-2026-001')).toContainText('Success');
  await expect(page.getByTestId('item-status-INV-2026-006')).toContainText('Success');
  await expect(page.getByTestId('item-status-INV-2026-007')).toContainText('Pending');
  await expect(page.getByTestId('item-status-INV-2026-018')).toContainText('Pending');
  await expect(page.getByTestId('report-input')).toHaveText('18');
  await expect(page.getByTestId('report-written')).toHaveText('6');
  await expect(page.getByTestId('report-duplicate')).toHaveText('0');
  await expect(page.getByTestId('report-missing')).toHaveText('12');
  await expect(page.getByTestId('report-faults')).toHaveText('1');
  await expect(page.getByTestId('fault-events')).toContainText('INVOICE_PAGE_TIMEOUT');
  await expect(page.getByTestId('run-log')).toContainText('Page 2 timed out');

  const countsAfterFirst = await getJson<{ counts: Record<string, number> }>(request, `${PORTAL}/api/downloads`);
  expect(Object.keys(countsAfterFirst.counts)).toHaveLength(6);
  expect(Object.values(countsAfterFirst.counts).every((count) => count === 1)).toBe(true);

  await page.getByTestId('recover-button').click();
  await expect(page.getByTestId('status-banner')).toContainText('Batch completed and reconciled', { timeout: 45_000 });
  await expect(page.getByTestId('report-status')).toContainText('Balanced');
  await expect(page.getByTestId('report-input')).toHaveText('18');
  await expect(page.getByTestId('report-written')).toHaveText('18');
  await expect(page.getByTestId('report-duplicate')).toHaveText('0');
  await expect(page.getByTestId('report-missing')).toHaveText('0');
  await expect(page.getByTestId('report-faults')).toHaveText('1');
  await expect(page.getByTestId('report-reconciled')).toHaveText('0');
  await expect(page.getByTestId('run-log')).toContainText('Page 1 already complete · skipping page load');
  await expect(page.getByTestId('run-log')).toContainText('SKIP INV-2026-001');
  await expect(page.getByTestId('run-log')).toContainText('DOWNLOADED INV-2026-018');

  // Portal download log proves page 1 was not re-downloaded during recovery.
  const countsFinal = await getJson<{ counts: Record<string, number> }>(request, `${PORTAL}/api/downloads`);
  expect(Object.keys(countsFinal.counts)).toHaveLength(18);
  expect(Object.values(countsFinal.counts).every((count) => count === 1)).toBe(true);

  // Every archived PDF exists on disk, starts with %PDF- and matches stored SHA-256.
  const detail = await getJson<{
    items: Array<{ businessKey: string; status: string; payloadJson: string }>;
  }>(request, `/api/batches/${batchId}`);
  expect(detail.items.every((item) => item.status === 'SUCCESS')).toBe(true);
  const hashes = new Set<string>();
  for (const item of detail.items) {
    const payload = parsePayload(item.payloadJson);
    const abs = path.join(ARTIFACT_ROOT, batchId, String(payload.filePath));
    expect(fs.existsSync(abs), `missing archive ${abs}`).toBe(true);
    const bytes = fs.readFileSync(abs);
    expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(payload.sha256);
    hashes.add(String(payload.sha256));
  }
  expect(hashes.size).toBe(18);

  // Artifact endpoint serves an archived PDF.
  const pdfResponse = await request.get(`/api/batches/${batchId}/artifacts/invoices/INV-2026-018.pdf`);
  expect(pdfResponse.status()).toBe(200);
  expect(pdfResponse.headers()['content-type']).toContain('application/pdf');
  expect((await pdfResponse.body()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

  await testInfo.attach('invoice-complete', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
});

test('fault variants: DOM-variant button fallback and fail-before-write 500 -> FAILED -> retry only the failed row', async ({
  request,
}) => {
  await resetPortal(request);
  const startResponse = await request.post('/api/batches', {
    data: {
      scenarioId: 'excel-to-form',
      faults: { failBeforeWriteAtKey: 'ORD-2026-0003', domVariant: true },
      headless: true,
    },
  });
  expect(startResponse.status()).toBe(202);
  const { batchId } = (await startResponse.json()) as { batchId: string };

  const afterInitial = await pollBatch(request, batchId, ['NEEDS_RECOVERY', 'COMPLETED', 'FAILED']);
  expect(afterInitial.batch.status).toBe('NEEDS_RECOVERY');
  const item3 = afterInitial.items.find((item) => item.businessKey === 'ORD-2026-0003');
  expect(item3?.status).toBe('FAILED');
  expect(item3?.lastError).toContain('SIMULATED_FAIL_BEFORE_WRITE');
  expect(afterInitial.items.filter((item) => item.status === 'SUCCESS')).toHaveLength(29);
  expect(afterInitial.latestReport).toMatchObject({
    input_count: 30,
    remote_written_count: 29,
    duplicate_count: 0,
    missing_count: 1,
    faults_injected: 1,
    reconciled_from_unknown: 0,
    complete: false,
  });
  const remoteAfterInitial = await getJson<{ count: number; records: Array<{ businessKey: string }> }>(
    request,
    `${PORTAL}/api/records`,
  );
  expect(remoteAfterInitial.count).toBe(29);
  expect(remoteAfterInitial.records.some((record) => record.businessKey === 'ORD-2026-0003')).toBe(false);

  const recoverResponse = await request.post(`/api/batches/${batchId}/recover`, { data: { headless: true } });
  expect(recoverResponse.status()).toBe(202);
  const afterRecovery = await pollBatch(request, batchId, ['COMPLETED', 'NEEDS_RECOVERY', 'FAILED']);
  expect(afterRecovery.batch.status).toBe('COMPLETED');
  expect(afterRecovery.items.every((item) => item.status === 'SUCCESS')).toBe(true);
  expect(afterRecovery.latestReport).toMatchObject({
    input_count: 30,
    remote_written_count: 30,
    duplicate_count: 0,
    missing_count: 0,
    faults_injected: 1,
    complete: true,
  });
  const attempts = await getJson<{ attempts: Array<{ businessKey: string; outcome: string }> }>(
    request,
    `${PORTAL}/api/attempts`,
  );
  expect(attempts.attempts.filter((attempt) => attempt.businessKey === 'ORD-2026-0003').map((attempt) => attempt.outcome)).toEqual([
    'FAIL_BEFORE_WRITE',
    'WRITTEN',
  ]);
  expect(attempts.attempts.filter((attempt) => attempt.outcome === 'FAIL_BEFORE_WRITE')).toHaveLength(1);
});
