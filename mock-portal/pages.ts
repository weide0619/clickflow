import type { InvoiceMeta, PortalFaults } from '../src/core/types';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const BASE_CSS = `
  :root { --navy:#102a43; --navy-2:#1d3f5e; --accent:#0e7490; --accent-2:#0891b2; --bg:#eef3f7; --ink:#102a43; --muted:#52677e; --line:#d9e2ec; --ok:#0f766e; --warn:#b45309; --danger:#b42318; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; color:var(--ink); background:var(--bg); }
  a { color:var(--accent); text-decoration:none; }
  a:hover { text-decoration:underline; }
  .topbar { background:var(--navy); color:#fff; padding:0 28px; display:flex; align-items:center; gap:28px; height:60px; }
  .brand { display:flex; align-items:center; gap:10px; font-weight:700; letter-spacing:-0.02em; font-size:16px; color:#fff; }
  .brand-mark { width:28px; height:28px; border-radius:7px; background:var(--accent-2); display:grid; place-items:center; font-family:Consolas,monospace; font-weight:800; color:#06222c; font-size:13px; }
  .topnav { display:flex; gap:4px; flex:1; }
  .topnav a { color:#cbd8e6; padding:8px 12px; border-radius:8px; font-size:13px; font-weight:600; }
  .topnav a.active, .topnav a:hover { background:rgba(255,255,255,.1); color:#fff; text-decoration:none; }
  .user { font-size:12px; color:#bcccdc; display:flex; align-items:center; gap:12px; }
  .user a { color:#fff; }
  .wrap { max-width:960px; margin:32px auto; padding:0 24px 48px; }
  .kicker { font-family:Consolas,monospace; font-size:11px; letter-spacing:.16em; text-transform:uppercase; color:var(--accent); font-weight:700; }
  h1 { margin:6px 0 6px; font-size:28px; letter-spacing:-0.03em; }
  .sub { color:var(--muted); font-size:14px; margin:0 0 22px; line-height:1.6; }
  .card { background:#fff; border:1px solid var(--line); border-radius:16px; padding:26px; box-shadow:0 20px 40px -32px rgba(16,42,67,.45); }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  .field { display:flex; flex-direction:column; gap:6px; margin-bottom:16px; }
  .field label { font-family:Consolas,monospace; font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); font-weight:700; }
  .field input, .field textarea { width:100%; border:1px solid var(--line); border-radius:10px; padding:11px 12px; font:inherit; font-size:14px; color:var(--ink); background:#fff; outline:none; }
  .field input:focus, .field textarea:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(14,116,144,.14); }
  .actions { display:flex; align-items:center; gap:12px; margin-top:6px; }
  button, .btn { display:inline-flex; align-items:center; gap:8px; border:none; border-radius:10px; background:var(--accent); color:#fff; padding:11px 18px; font:inherit; font-size:14px; font-weight:700; cursor:pointer; }
  button:hover, .btn:hover { background:var(--accent-2); text-decoration:none; }
  button:disabled { opacity:.6; cursor:wait; }
  .hint { font-size:12px; color:var(--muted); }
  .result { margin-top:18px; border-radius:12px; padding:14px 16px; font-size:14px; border:1px solid; }
  .result.ok { background:#ecfdf5; border-color:#a7f3d0; color:#065f46; }
  .result.err { background:#fef2f2; border-color:#fecaca; color:#991b1b; }
  .receipt-id { font-family:Consolas,monospace; font-weight:800; font-size:16px; }
  .table { width:100%; border-collapse:collapse; font-size:14px; }
  .table th { text-align:left; padding:10px 12px; font-family:Consolas,monospace; font-size:10px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); border-bottom:1px solid var(--line); background:#f8fafc; }
  .table td { padding:13px 12px; border-bottom:1px solid #edf2f7; vertical-align:middle; }
  .table tr:last-child td { border-bottom:none; }
  .mono { font-family:Consolas,monospace; font-size:12px; }
  .pill { display:inline-flex; align-items:center; border-radius:999px; padding:4px 9px; font-size:11px; font-weight:700; background:#e0f2fe; color:#075985; }
  .filter { display:flex; gap:8px; margin-bottom:16px; }
  .filter input { flex:1; border:1px solid var(--line); border-radius:10px; padding:10px 12px; font:inherit; font-size:14px; }
  .pager { display:flex; align-items:center; justify-content:space-between; margin-top:16px; font-size:13px; color:var(--muted); }
  .pager .links { display:flex; gap:8px; }
  .pager a, .pager span { padding:8px 12px; border-radius:8px; border:1px solid var(--line); background:#fff; font-weight:600; }
  .pager span.disabled { opacity:.45; }
  .login-wrap { min-height:100vh; display:grid; place-items:center; padding:24px; background:linear-gradient(135deg,#102a43 0%,#1d3f5e 55%,#0e7490 100%); }
  .login-card { width:100%; max-width:400px; background:#fff; border-radius:18px; padding:30px; box-shadow:0 30px 60px -30px rgba(0,0,0,.5); }
  .login-brand { display:flex; align-items:center; gap:10px; font-weight:800; font-size:18px; margin-bottom:6px; }
  .login-card p { color:var(--muted); font-size:13px; line-height:1.6; }
  .error-text { color:#b42318; font-size:13px; margin:0 0 12px; }
  @media (max-width: 700px) {
    .grid { grid-template-columns:minmax(0,1fr); }
    .topbar { flex-wrap:wrap; height:auto; gap:12px; padding:14px; }
    .topnav { order:3; flex-basis:100%; overflow-x:auto; }
    .topnav a { white-space:nowrap; padding:13px 10px; }
    .wrap { margin:20px auto; padding:0 12px 32px; }
    .card { padding:16px; overflow-x:auto; }
    .filter, .pager { flex-wrap:wrap; gap:10px; }
    input, select, button { min-height:44px; max-width:100%; }
  }
`;

function shell(title: string, active: 'form' | 'invoices' | 'none', body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} · Northwind Ops Portal</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/form"><span class="brand-mark">N</span> Northwind Ops Portal</a>
    <nav class="topnav">
      <a href="/form" class="${active === 'form' ? 'active' : ''}" data-testid="nav-form">Service Entry</a>
      <a href="/invoices" class="${active === 'invoices' ? 'active' : ''}" data-testid="nav-invoices">Invoice Center</a>
    </nav>
    <div class="user"><span>demo.user@northwind.test</span><a href="/logout" data-testid="logout-link">Sign out</a></div>
  </header>
  ${body}
</body>
</html>`;
}

export function loginPage(error?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Sign in · Northwind Ops Portal</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <div class="login-wrap">
    <div class="login-card">
      <div class="login-brand"><span class="brand-mark">N</span> Northwind Ops Portal</div>
      <p>Legacy internal portal used as a deterministic automation target. Demo credentials: <strong>demo</strong> / <strong>demo123</strong>.</p>
      ${error ? `<p class="error-text" data-testid="login-error">${escapeHtml(error)}</p>` : ''}
      <form method="post" action="/login">
        <div class="field">
          <label for="username">Username</label>
          <input id="username" name="username" value="demo" autocomplete="username" data-testid="login-username" required />
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" value="demo123" autocomplete="current-password" data-testid="login-password" required />
        </div>
        <div class="actions"><button type="submit" data-testid="login-submit">Sign in to portal</button></div>
      </form>
    </div>
  </div>
</body>
</html>`;
}

export function formPage(faults: PortalFaults): string {
  const buttonLabel = faults.domVariant ? 'Send entry' : 'Submit entry';
  const body = `
  <main class="wrap">
    <div class="kicker">Service desk · manual entry</div>
    <h1>Service Entry Form</h1>
    <p class="sub">Create a service entry in the ERP portal. Each accepted entry receives a unique receipt ID. Use a unique <span class="mono">business_key</span> per row.</p>
    <section class="card">
      <form id="entry-form" data-testid="entry-form" autocomplete="off">
        <div class="grid">
          <div class="field">
            <label for="business_key">Business key</label>
            <input id="business_key" name="business_key" placeholder="ORD-2026-0001" data-testid="entry-business-key" required />
          </div>
          <div class="field">
            <label for="customer_name">Customer name</label>
            <input id="customer_name" name="customer_name" placeholder="Acme Manufacturing" data-testid="entry-customer-name" required />
          </div>
          <div class="field">
            <label for="amount">Amount</label>
            <input id="amount" name="amount" placeholder="1240.50" data-testid="entry-amount" required />
          </div>
          <div class="field">
            <label for="notes">Notes</label>
            <input id="notes" name="notes" placeholder="Optional reference" data-testid="entry-notes" />
          </div>
        </div>
        <div class="actions">
          <button id="entry-submit" type="submit" data-testid="entry-submit">${escapeHtml(buttonLabel)}</button>
          <span class="hint">Button label may vary in DOM-variant drills; automation uses a resilient locator chain.</span>
        </div>
      </form>
      <div id="receipt-box" class="result ok" data-testid="entry-receipt" hidden>
        Entry accepted · Receipt <span id="receipt-id" class="receipt-id"></span>
      </div>
      <div id="error-box" class="result err" data-testid="entry-error" hidden></div>
    </section>
  </main>
  <script>
    (function () {
      var form = document.getElementById('entry-form');
      var receiptBox = document.getElementById('receipt-box');
      var errorBox = document.getElementById('error-box');
      var button = document.getElementById('entry-submit');
      var originalLabel = button.textContent;
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        receiptBox.hidden = true;
        errorBox.hidden = true;
        button.disabled = true;
        button.textContent = 'Sending…';
        var payload = {
          businessKey: document.getElementById('business_key').value.trim(),
          customerName: document.getElementById('customer_name').value.trim(),
          amount: document.getElementById('amount').value.trim(),
          notes: document.getElementById('notes').value.trim()
        };
        try {
          var response = await fetch('/api/records', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          var data = await response.json().catch(function () { return {}; });
          if (!response.ok) {
            errorBox.textContent = (data.code ? data.code + ': ' : '') + (data.message || ('HTTP ' + response.status));
            errorBox.dataset.code = data.code || 'HTTP_' + response.status;
            errorBox.hidden = false;
            return;
          }
          document.getElementById('receipt-id').textContent = data.record.receiptId;
          receiptBox.hidden = false;
        } catch (error) {
          errorBox.textContent = 'Network error — no response received from the portal.';
          errorBox.dataset.code = 'NETWORK_DROP';
          errorBox.hidden = false;
        } finally {
          button.disabled = false;
          button.textContent = originalLabel;
        }
      });
    })();
  </script>`;
  return shell('Service Entry', 'form', body);
}

export function invoicesPage(input: {
  items: InvoiceMeta[];
  page: number;
  totalPages: number;
  totalItems: number;
  query: string;
}): string {
  const rows = input.items
    .map(
      (invoice) => `<tr data-testid="invoice-row-${escapeHtml(invoice.invoiceNo)}">
        <td class="mono"><strong>${escapeHtml(invoice.invoiceNo)}</strong></td>
        <td>${escapeHtml(invoice.vendor)}</td>
        <td class="mono">${escapeHtml(invoice.issueDate)}</td>
        <td class="mono">${escapeHtml(invoice.currency)} ${escapeHtml(invoice.amount)}</td>
        <td style="text-align:right"><a class="btn" href="/invoices/${escapeHtml(invoice.invoiceNo)}/download" data-testid="download-${escapeHtml(invoice.invoiceNo)}">Download PDF</a></td>
      </tr>`,
    )
    .join('');
  const prev =
    input.page > 1
      ? `<a href="/invoices?page=${input.page - 1}${input.query ? `&q=${encodeURIComponent(input.query)}` : ''}" data-testid="pagination-prev">← Previous</a>`
      : `<span class="disabled">← Previous</span>`;
  const next =
    input.page < input.totalPages
      ? `<a href="/invoices?page=${input.page + 1}${input.query ? `&q=${encodeURIComponent(input.query)}` : ''}" data-testid="pagination-next">Next →</a>`
      : `<span class="disabled">Next →</span>`;

  const body = `
  <main class="wrap">
    <div class="kicker">Accounts payable · archive source</div>
    <h1>Invoice Center</h1>
    <p class="sub">${input.totalItems} mock invoices across ${input.totalPages} pages. Each PDF is a real, downloadable document generated locally for automation drills.</p>
    <section class="card">
      <form class="filter" method="get" action="/invoices">
        <input name="q" value="${escapeHtml(input.query)}" placeholder="Filter by invoice no., vendor, date or currency…" data-testid="invoice-search" />
        <button type="submit" data-testid="invoice-filter-submit">Filter</button>
      </form>
      <table class="table" data-testid="invoice-table">
        <thead><tr><th>Invoice</th><th>Vendor</th><th>Issue date</th><th>Amount</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" style="color:#627d98">No invoices match this filter.</td></tr>'}</tbody>
      </table>
      <div class="pager">
        <span data-testid="pagination-info">Page ${input.page} of ${input.totalPages}</span>
        <div class="links">${prev}${next}</div>
      </div>
    </section>
  </main>`;
  return shell('Invoice Center', 'invoices', body);
}

export function errorPage(status: number, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${status} · Northwind Ops Portal</title><style>${BASE_CSS}</style></head>
  <body><div class="login-wrap"><div class="login-card"><div class="kicker">Portal error</div><h1>${status}</h1><p data-testid="portal-error">${escapeHtml(message)}</p></div></div></body></html>`;
}
