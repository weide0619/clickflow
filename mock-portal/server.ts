import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeFaults } from '../src/core/faults';
import { PortalDatabase } from './db';
import { FaultController } from './fault-control';
import { findInvoice, generateInvoicePdf, INVOICES, listInvoices } from './invoices';
import { errorPage, formPage, invoicesPage, loginPage } from './pages';

export interface PortalServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
}

export interface PortalServerHandle {
  server: Server;
  db: PortalDatabase;
  faults: FaultController;
  port: number;
  url: string;
  close: () => Promise<void>;
}

const COOKIE_NAME = 'portal_session';
const PAGE_TIMEOUT_MS = 6000;

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function redirect(res: ServerResponse, location: string, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...extraHeaders });
  res.end();
}

async function readBody(req: IncomingMessage, limit = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > limit) throw new Error('Request body too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createPortalServer(options: PortalServerOptions = {}): PortalServerHandle {
  const port = options.port ?? 4010;
  const host = options.host ?? '127.0.0.1';
  const dbPath = options.dbPath ?? process.env.MOCK_PORTAL_DB ?? path.join(process.cwd(), 'data', 'mock-portal.db');
  const db = new PortalDatabase(dbPath);
  const faults = new FaultController();
  const sessions = new Map<string, { username: string; createdAt: number }>();

  function sessionFor(req: IncomingMessage): { username: string } | null {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (!token) return null;
    return sessions.get(token) ?? null;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${port}`}`);
    const pathname = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const session = sessionFor(req);

    if (method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { status: 'ok', service: 'mock-portal', time: Date.now() });
      return;
    }

    if (method === 'GET' && pathname === '/login') {
      sendHtml(res, 200, loginPage());
      return;
    }

    if (method === 'POST' && pathname === '/login') {
      const params = new URLSearchParams(await readBody(req));
      const username = (params.get('username') ?? '').trim();
      const password = params.get('password') ?? '';
      if (username === 'demo' && password === 'demo123') {
        const token = randomBytes(18).toString('hex');
        sessions.set(token, { username, createdAt: Date.now() });
        redirect(res, '/form', { 'Set-Cookie': `${COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax` });
        return;
      }
      sendHtml(res, 401, loginPage('Invalid username or password. Demo credentials: demo / demo123.'));
      return;
    }

    if (method === 'GET' && pathname === '/logout') {
      const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
      if (token) sessions.delete(token);
      redirect(res, '/login', { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax` });
      return;
    }

    if (method === 'GET' && pathname === '/') {
      redirect(res, session ? '/form' : '/login');
      return;
    }

    if (method === 'GET' && pathname === '/form') {
      if (!session) {
        redirect(res, '/login');
        return;
      }
      sendHtml(res, 200, formPage(faults.get()));
      return;
    }

    if (method === 'GET' && pathname === '/invoices') {
      if (!session) {
        redirect(res, '/login');
        return;
      }
      const page = Number(url.searchParams.get('page') ?? '1');
      const query = url.searchParams.get('q') ?? '';
      const currentFaults = faults.get();
      if (currentFaults.invoiceFailPage != null && currentFaults.invoiceFailPage === page) {
        // Simulates an upstream page timeout: hold the request, then fail if the client is still waiting.
        const timer = setTimeout(() => {
          if (!res.writableEnded && !res.destroyed) {
            sendHtml(res, 504, errorPage(504, `Invoice Center upstream timed out while loading page ${page}`));
          }
        }, PAGE_TIMEOUT_MS);
        timer.unref?.();
        res.on('close', () => clearTimeout(timer));
        return;
      }
      sendHtml(res, 200, invoicesPage(listInvoices({ page: Number.isFinite(page) ? page : 1, query })));
      return;
    }

    const downloadMatch = pathname.match(/^\/invoices\/([A-Za-z0-9-]+)\/download$/);
    if (method === 'GET' && downloadMatch) {
      if (!session) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Portal session required' });
        return;
      }
      const invoice = findInvoice(downloadMatch[1] ?? '');
      if (!invoice) {
        sendHtml(res, 404, errorPage(404, 'Invoice not found'));
        return;
      }
      db.logDownload(invoice.invoiceNo);
      const pdf = await generateInvoicePdf(invoice);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${invoice.invoiceNo}.pdf"`,
        'Content-Length': pdf.length,
        'Cache-Control': 'no-store',
      });
      res.end(Buffer.from(pdf));
      return;
    }

    if (method === 'POST' && pathname === '/api/records') {
      if (!session) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Portal session required' });
        return;
      }
      const body = safeJson(await readBody(req));
      if (!body || typeof body !== 'object') {
        sendJson(res, 400, { code: 'BAD_REQUEST', message: 'JSON body required' });
        return;
      }
      const record = body as Record<string, unknown>;
      const businessKey = typeof record.businessKey === 'string' ? record.businessKey.trim() : '';
      const customerName = typeof record.customerName === 'string' ? record.customerName.trim() : '';
      const amount = typeof record.amount === 'string' ? record.amount.trim() : '';
      const notes = typeof record.notes === 'string' ? record.notes.trim() : '';
      if (!businessKey || !customerName || !amount) {
        sendJson(res, 422, { code: 'VALIDATION_ERROR', message: 'businessKey, customerName and amount are required' });
        return;
      }

      const currentFaults = faults.get();
      if (currentFaults.failBeforeWriteAtKey === businessKey) {
        db.logAttempt(businessKey, 'FAIL_BEFORE_WRITE', null);
        sendJson(res, 500, {
          code: 'SIMULATED_FAIL_BEFORE_WRITE',
          message: 'Upstream ERP rejected the entry before write (injected fault)',
        });
        return;
      }

      if (currentFaults.dropResponseAfterWriteAtKey === businessKey) {
        // Commit the row and receipt, then hold the HTTP response open without
        // sending anything. The browser's fetch stays pending (so it does NOT
        // auto-retry the POST on a fresh socket), while the automation driver
        // hits its 4s response timeout: remote written, client in the dark.
        db.createRecord({ businessKey, customerName, amount, notes, outcome: 'DROPPED_AFTER_WRITE' });
        const timer = setTimeout(() => {
          res.socket?.destroy();
        }, 20_000);
        timer.unref?.();
        res.on('close', () => clearTimeout(timer));
        return;
      }

      const created = db.createRecord({ businessKey, customerName, amount, notes, outcome: 'WRITTEN' });
      sendJson(res, 201, { ok: true, record: created });
      return;
    }

    if (method === 'GET' && pathname === '/api/records') {
      const businessKey = url.searchParams.get('businessKey');
      if (businessKey) {
        const records = db.findByBusinessKey(businessKey);
        sendJson(res, 200, { businessKey, found: records.length > 0, records });
      } else {
        const records = db.listRecords();
        sendJson(res, 200, { records, count: records.length });
      }
      return;
    }

    if (method === 'GET' && pathname === '/api/invoices') {
      sendJson(res, 200, { invoices: INVOICES });
      return;
    }

    if (method === 'GET' && pathname === '/api/downloads') {
      sendJson(res, 200, { counts: db.downloadCounts(), events: db.listDownloadEvents() });
      return;
    }

    if (method === 'GET' && pathname === '/api/attempts') {
      sendJson(res, 200, { attempts: db.listAttempts() });
      return;
    }

    if (method === 'GET' && pathname === '/api/faults') {
      sendJson(res, 200, faults.get());
      return;
    }

    if (method === 'POST' && pathname === '/api/faults') {
      try {
        const body = safeJson(await readBody(req));
        sendJson(res, 200, faults.set(body));
      } catch (error) {
        sendJson(res, 400, { code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : 'Invalid faults' });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/faults/reset') {
      sendJson(res, 200, faults.reset());
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/reset') {
      db.reset();
      faults.reset();
      sendJson(res, 200, { ok: true, records: 0, faults: faults.get() });
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Unknown portal API route' });
      return;
    }
    sendHtml(res, 404, errorPage(404, 'Page not found'));
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((error) => {
      console.error('[mock-portal] request failed', error);
      sendJson(res, 500, { code: 'PORTAL_ERROR', message: error instanceof Error ? error.message : 'Portal error' });
    });
  });

  return {
    server,
    db,
    faults,
    port,
    url: `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
        // Do not let hanging fault-injected invoice requests block shutdown.
        server.closeAllConnections?.();
      }),
  };
}

const isMain =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.MOCK_PORTAL_PORT ?? 4010);
  const handle = createPortalServer({ port });
  handle.server.listen(port, '127.0.0.1', () => {
    console.log(`[mock-portal] listening on ${handle.url} (db: ${handle.db.sqlite.name})`);
  });
  const shutdown = () => {
    void handle.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
