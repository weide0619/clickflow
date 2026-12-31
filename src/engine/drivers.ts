import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { portalBaseUrl } from '@/db/runtime';
import type { FormRowInput } from '@/core/types';

export interface FormSubmitResult {
  outcome: 'SUCCESS' | 'REMOTE_5XX' | 'AMBIGUOUS';
  receiptId?: string;
  remoteRecordId?: number;
  error?: string;
  screenshotPath?: string | null;
}

export interface FormDriver {
  open: () => Promise<void>;
  submit: (row: FormRowInput) => Promise<FormSubmitResult>;
  close: () => Promise<void>;
}

export interface InvoiceDriver {
  open: () => Promise<void>;
  loadPage: (page: number) => Promise<string[]>;
  downloadInvoice: (invoiceNo: string) => Promise<Buffer>;
  close: () => Promise<void>;
}

export interface DriverContext {
  batchId: string;
  runId: string;
  artifactsDir: string;
  portalUrl: string;
  channel?: string;
  headless?: boolean;
}

export type FormDriverFactory = (ctx: DriverContext) => Promise<FormDriver> | FormDriver;
export type InvoiceDriverFactory = (ctx: DriverContext) => Promise<InvoiceDriver> | InvoiceDriver;

export class InvoicePageTimeoutError extends Error {
  readonly code = 'INVOICE_PAGE_TIMEOUT';
  readonly page: number;
  constructor(page: number, message: string) {
    super(message);
    this.name = 'InvoicePageTimeoutError';
    this.page = page;
  }
}

function resolveChannel(ctx: DriverContext): string {
  return ctx.channel?.trim() || process.env.PLAYWRIGHT_CHANNEL?.trim() || 'chrome';
}

function resolveHeadless(ctx: DriverContext): boolean {
  if (ctx.headless !== undefined) return ctx.headless;
  return process.env.CLICKFLOW_HEADLESS !== '0';
}

async function ensureLoggedIn(page: Page, baseUrl: string, targetPath: string, waitSelector: string): Promise<void> {
  await page.goto(`${baseUrl}${targetPath}`, { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/login')) {
    await page.getByTestId('login-username').fill('demo');
    await page.getByTestId('login-password').fill('demo123');
    await page.getByTestId('login-submit').click();
    await page.waitForLoadState('domcontentloaded');
    // Login always lands on /form; navigate to the scenario's actual target page.
    await page.goto(`${baseUrl}${targetPath}`, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForSelector(waitSelector, { timeout: 10_000 });
}

export class PlaywrightFormDriver implements FormDriver {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private readonly baseUrl: string;

  constructor(private readonly ctx: DriverContext) {
    this.baseUrl = ctx.portalUrl.replace(/\/$/, '');
  }

  async open(): Promise<void> {
    this.browser = await chromium.launch({ channel: resolveChannel(this.ctx), headless: resolveHeadless(this.ctx) });
    this.context = await this.browser.newContext({ viewport: { width: 1280, height: 860 } });
    this.page = await this.context.newPage();
    await ensureLoggedIn(this.page, this.baseUrl, '/form', '[data-testid="entry-form"]');
  }

  /**
   * Resilient locator chain for the submit button: exact label -> DOM-variant
   * label ("Send entry") -> broad semantic regex -> stable id fallback.
   */
  private async resolveSubmitButton() {
    const page = this.page!;
    const candidates = [
      page.getByRole('button', { name: /^Submit entry$/i }),
      page.getByRole('button', { name: /^Send entry$/i }),
      page.getByRole('button', { name: /submit|send|save/i }),
      page.locator('#entry-submit'),
      page.locator('button[type="submit"]'),
    ];
    for (const locator of candidates) {
      if ((await locator.count()) > 0 && (await locator.first().isVisible().catch(() => false))) {
        return locator.first();
      }
    }
    return page.locator('button[type="submit"]').first();
  }

  private async captureEvidence(businessKey: string, tag: string): Promise<{ screenshotPath: string | null; domPath: string | null }> {
    const page = this.page;
    if (!page) return { screenshotPath: null, domPath: null };
    const dir = path.join(this.ctx.artifactsDir, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const safeKey = businessKey.replace(/[^A-Za-z0-9._-]/g, '_');
    const base = `${safeKey}-${tag}-${Date.now()}`;
    const absShot = path.join(dir, `${base}.png`);
    const absDom = path.join(dir, `${base}.html`);
    let screenshotPath: string | null = null;
    let domPath: string | null = null;
    try {
      await page.screenshot({ path: absShot, fullPage: true });
      screenshotPath = path.relative(this.ctx.artifactsDir, absShot).replace(/\\/g, '/');
    } catch {
      screenshotPath = null;
    }
    try {
      fs.writeFileSync(absDom, await page.content(), 'utf8');
      domPath = path.relative(this.ctx.artifactsDir, absDom).replace(/\\/g, '/');
    } catch {
      domPath = null;
    }
    return { screenshotPath, domPath };
  }

  async submit(row: FormRowInput): Promise<FormSubmitResult> {
    const page = this.page;
    if (!page) return { outcome: 'AMBIGUOUS', error: 'Form driver was not opened' };

    try {
      await page.getByTestId('entry-business-key').fill(row.businessKey);
      await page.getByTestId('entry-customer-name').fill(row.customerName);
      await page.getByTestId('entry-amount').fill(row.amount);
      await page.getByTestId('entry-notes').fill(row.notes ?? '');
      const button = await this.resolveSubmitButton();

      const responsePromise = page.waitForResponse(
        (response) => response.url().includes('/api/records') && response.request().method() === 'POST',
        { timeout: 4000 },
      );
      await button.click();

      let response;
      try {
        response = await responsePromise;
      } catch {
        // Timeout / dropped connection: the portal may have committed the row.
        const evidence = await this.captureEvidence(row.businessKey, 'timeout');
        return {
          outcome: 'AMBIGUOUS',
          error: 'No response within 4000ms after submit — remote may already have committed the entry',
          screenshotPath: evidence.screenshotPath,
        };
      }

      if (!response.ok()) {
        const evidence = await this.captureEvidence(row.businessKey, `http-${response.status()}`);
        let message = `HTTP ${response.status()}`;
        try {
          const body = (await response.json()) as { message?: string; code?: string };
          if (body?.message) message = `HTTP ${response.status()} ${body.code ?? ''}: ${body.message}`.trim();
        } catch {
          // non-JSON error body
        }
        return {
          outcome: response.status() >= 500 ? 'REMOTE_5XX' : 'AMBIGUOUS',
          error: message,
          screenshotPath: evidence.screenshotPath,
        };
      }

      const body = (await response.json().catch(() => null)) as
        | { record?: { id?: number; receiptId?: string } }
        | null;
      const receiptId = body?.record?.receiptId;
      if (!receiptId) {
        const evidence = await this.captureEvidence(row.businessKey, 'missing-receipt');
        return {
          outcome: 'AMBIGUOUS',
          error: '2xx response did not contain a receiptId',
          screenshotPath: evidence.screenshotPath,
        };
      }
      return {
        outcome: 'SUCCESS',
        receiptId,
        remoteRecordId: typeof body?.record?.id === 'number' ? body.record.id : undefined,
      };
    } catch (error) {
      const evidence = await this.captureEvidence(row.businessKey, 'exception').catch(() => ({
        screenshotPath: null,
        domPath: null,
      }));
      return {
        outcome: 'AMBIGUOUS',
        error: error instanceof Error ? error.message : String(error),
        screenshotPath: evidence.screenshotPath,
      };
    }
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
    this.context = null;
    this.page = null;
  }
}

export class PlaywrightInvoiceDriver implements InvoiceDriver {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private readonly baseUrl: string;

  constructor(private readonly ctx: DriverContext) {
    this.baseUrl = ctx.portalUrl.replace(/\/$/, '');
  }

  async open(): Promise<void> {
    this.browser = await chromium.launch({ channel: resolveChannel(this.ctx), headless: resolveHeadless(this.ctx) });
    this.context = await this.browser.newContext({ viewport: { width: 1280, height: 860 } });
    this.page = await this.context.newPage();
    await ensureLoggedIn(this.page, this.baseUrl, '/invoices?page=1', '[data-testid="invoice-table"]');
  }

  async loadPage(pageNumber: number): Promise<string[]> {
    const page = this.page;
    if (!page) throw new Error('Invoice driver was not opened');
    try {
      const response = await page.goto(`${this.baseUrl}/invoices?page=${pageNumber}`, {
        waitUntil: 'domcontentloaded',
        timeout: 3500,
      });
      if (!response || response.status() >= 500) {
        throw new InvoicePageTimeoutError(
          pageNumber,
          `Invoice Center page ${pageNumber} returned HTTP ${response?.status() ?? 'no response'}`,
        );
      }
      await page.waitForSelector('[data-testid="invoice-table"]', { timeout: 2500 });
      const rows = await page.locator('[data-testid="invoice-table"] tbody tr').all();
      const invoiceNos: string[] = [];
      for (const row of rows) {
        const testId = await row.getAttribute('data-testid');
        if (testId?.startsWith('invoice-row-')) invoiceNos.push(testId.slice('invoice-row-'.length));
      }
      return invoiceNos;
    } catch (error) {
      if (error instanceof InvoicePageTimeoutError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (/timeout/i.test(message)) {
        throw new InvoicePageTimeoutError(pageNumber, `Invoice Center page ${pageNumber} timed out after 3500ms`);
      }
      throw error;
    }
  }

  async downloadInvoice(invoiceNo: string): Promise<Buffer> {
    if (!this.context) throw new Error('Invoice driver was not opened');
    const response = await this.context.request.get(
      `${this.baseUrl}/invoices/${encodeURIComponent(invoiceNo)}/download`,
      { timeout: 10_000 },
    );
    if (!response.ok()) {
      throw new Error(`Invoice download failed for ${invoiceNo}: HTTP ${response.status()}`);
    }
    return Buffer.from(await response.body());
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
    this.context = null;
    this.page = null;
  }
}

export function defaultFormDriverFactory(ctx: DriverContext): FormDriver {
  return new PlaywrightFormDriver({ ...ctx, portalUrl: ctx.portalUrl || portalBaseUrl() });
}

export function defaultInvoiceDriverFactory(ctx: DriverContext): InvoiceDriver {
  return new PlaywrightInvoiceDriver({ ...ctx, portalUrl: ctx.portalUrl || portalBaseUrl() });
}
