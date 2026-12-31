import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const APP = (process.env.CLICKFLOW_DEMO_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const PORTAL = (process.env.CLICKFLOW_PORTAL_URL ?? 'http://127.0.0.1:4010').replace(/\/$/, '');
const OUT = path.resolve(process.cwd(), 'docs', 'screenshots');
const channel = process.env.PLAYWRIGHT_CHANNEL?.trim() || 'chrome';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(url, body = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function get(url) { const res = await fetch(url); return res.json(); }
async function waitBatch(batchId, statuses, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const detail = await get(`${APP}/api/batches/${batchId}`);
    if (statuses.includes(detail.batch.status)) return detail;
    await sleep(400);
  }
  throw new Error('timeout waiting for batch ' + batchId);
}

async function main() {
  // Reset portal and run the two showcase batches through their recovery lifecycle.
  await post(`${PORTAL}/api/admin/reset`);
  const excel = await post(`${APP}/api/batches`, { scenarioId: 'excel-to-form', faults: { dropResponseAfterWriteAtKey: 'ORD-2026-0018' }, headless: true });
  const excelId = excel.body.batchId;
  await waitBatch(excelId, ['NEEDS_RECOVERY']);

  const browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(`${APP}/batches/${excelId}`, { waitUntil: 'networkidle' });
  await sleep(800);
  await page.screenshot({ path: path.join(OUT, '02-batch-unknown-halted.png'), fullPage: true });
  console.log('captured 02-batch-unknown-halted.png');

  await post(`${APP}/api/batches/${excelId}/recover`, { headless: true });
  await waitBatch(excelId, ['COMPLETED']);
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(800);
  await page.screenshot({ path: path.join(OUT, '03-batch-reconciled.png'), fullPage: true });
  console.log('captured 03-batch-reconciled.png');

  const invoice = await post(`${APP}/api/batches`, { scenarioId: 'invoice-collector', faults: { invoiceFailPage: 2 }, headless: true });
  const invoiceId = invoice.body.batchId;
  await waitBatch(invoiceId, ['NEEDS_RECOVERY']);
  await post(`${APP}/api/batches/${invoiceId}/recover`, { headless: true });
  await waitBatch(invoiceId, ['COMPLETED']);
  await page.goto(`${APP}/batches/${invoiceId}`, { waitUntil: 'networkidle' });
  await sleep(800);
  await page.screenshot({ path: path.join(OUT, '04-invoice-reconciled.png'), fullPage: true });
  console.log('captured 04-invoice-reconciled.png');

  await page.goto(`${APP}/`, { waitUntil: 'networkidle' });
  await sleep(700);
  await page.screenshot({ path: path.join(OUT, '01-control-room.png'), fullPage: true });
  console.log('captured 01-control-room.png');

  await page.goto(`${APP}/batches`, { waitUntil: 'networkidle' });
  await sleep(500);
  await page.screenshot({ path: path.join(OUT, '05-batches.png'), fullPage: true });
  console.log('captured 05-batches.png');

  // Mock portal pages (login first).
  await page.goto(`${PORTAL}/login`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(OUT, '06-portal-login.png'), fullPage: true });
  await page.getByTestId('login-submit').click();
  await page.waitForSelector('[data-testid="entry-form"]');
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, '07-portal-form.png'), fullPage: true });
  await page.goto(`${PORTAL}/invoices?page=1`, { waitUntil: 'networkidle' });
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, '08-portal-invoices.png'), fullPage: true });
  console.log('captured portal screenshots');

  await browser.close();
}

main().catch((error) => { console.error(error); process.exit(1); });
