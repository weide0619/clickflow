import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { InvoiceMeta } from '../src/core/types';

export const INVOICES: InvoiceMeta[] = [
  { invoiceNo: 'INV-2026-001', vendor: 'Meridian Industrial Supply', issueDate: '2026-11-02', currency: 'USD', amount: '1284.50', page: 1 },
  { invoiceNo: 'INV-2026-002', vendor: 'Harbor Fasteners Pte Ltd', issueDate: '2026-11-03', currency: 'SGD', amount: '642.00', page: 1 },
  { invoiceNo: 'INV-2026-003', vendor: 'Northstar Calibration Services', issueDate: '2026-11-05', currency: 'USD', amount: '2350.00', page: 1 },
  { invoiceNo: 'INV-2026-004', vendor: 'Kestrel Safety Equipment', issueDate: '2026-11-06', currency: 'MYR', amount: '4180.75', page: 1 },
  { invoiceNo: 'INV-2026-005', vendor: 'BlueLine Electrical Wholesale', issueDate: '2026-11-08', currency: 'USD', amount: '876.20', page: 1 },
  { invoiceNo: 'INV-2026-006', vendor: 'Summit Office & Print', issueDate: '2026-11-09', currency: 'SGD', amount: '312.40', page: 1 },
  { invoiceNo: 'INV-2026-007', vendor: 'Atlas Power Tools', issueDate: '2026-11-11', currency: 'USD', amount: '1540.00', page: 2 },
  { invoiceNo: 'INV-2026-008', vendor: 'Lion City Logistics', issueDate: '2026-11-12', currency: 'SGD', amount: '980.00', page: 2 },
  { invoiceNo: 'INV-2026-009', vendor: 'Precision Bearing Works', issueDate: '2026-11-14', currency: 'MYR', amount: '2765.30', page: 2 },
  { invoiceNo: 'INV-2026-010', vendor: 'Everest Industrial Gases', issueDate: '2026-11-15', currency: 'USD', amount: '1120.00', page: 2 },
  { invoiceNo: 'INV-2026-011', vendor: 'Pacific Valve & Fittings', issueDate: '2026-11-17', currency: 'SGD', amount: '2045.60', page: 2 },
  { invoiceNo: 'INV-2026-012', vendor: 'Redwood IT Hardware', issueDate: '2026-11-18', currency: 'USD', amount: '3890.00', page: 2 },
  { invoiceNo: 'INV-2026-013', vendor: 'Straits Chemical Supply', issueDate: '2026-11-20', currency: 'MYR', amount: '934.80', page: 3 },
  { invoiceNo: 'INV-2026-014', vendor: 'Cascade Pump Systems', issueDate: '2026-11-21', currency: 'USD', amount: '4475.00', page: 3 },
  { invoiceNo: 'INV-2026-015', vendor: 'Orchid Facilities Services', issueDate: '2026-11-23', currency: 'SGD', amount: '760.00', page: 3 },
  { invoiceNo: 'INV-2026-016', vendor: 'Ironclad PPE Trading', issueDate: '2026-11-24', currency: 'MYR', amount: '1588.90', page: 3 },
  { invoiceNo: 'INV-2026-017', vendor: 'BrightGrid Solar Components', issueDate: '2026-11-26', currency: 'USD', amount: '5210.45', page: 3 },
  { invoiceNo: 'INV-2026-018', vendor: 'Sentinel Fire & Safety', issueDate: '2026-11-28', currency: 'SGD', amount: '1340.00', page: 3 },
];

export const INVOICES_PER_PAGE = 6;

export function findInvoice(invoiceNo: string): InvoiceMeta | undefined {
  return INVOICES.find((invoice) => invoice.invoiceNo === invoiceNo);
}

export function listInvoices(options: { page?: number; query?: string } = {}): {
  items: InvoiceMeta[];
  page: number;
  totalPages: number;
  totalItems: number;
  query: string;
} {
  const query = (options.query ?? '').trim();
  const filtered = query
    ? INVOICES.filter((invoice) =>
        [invoice.invoiceNo, invoice.vendor, invoice.issueDate, invoice.currency].join(' ').toLowerCase().includes(query.toLowerCase()),
      )
    : INVOICES;
  const totalPages = Math.max(1, Math.ceil(filtered.length / INVOICES_PER_PAGE));
  const page = Math.min(Math.max(1, Math.trunc(options.page ?? 1)), totalPages);
  const start = (page - 1) * INVOICES_PER_PAGE;
  return {
    items: filtered.slice(start, start + INVOICES_PER_PAGE),
    page,
    totalPages,
    totalItems: filtered.length,
    query,
  };
}

const pdfCache = new Map<string, Uint8Array>();

/** Generates a real, parseable single-page PDF for each mock invoice. */
export async function generateInvoicePdf(meta: InvoiceMeta): Promise<Uint8Array> {
  const cached = pdfCache.get(meta.invoiceNo);
  if (cached) return cached;

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const ink = rgb(0.08, 0.13, 0.2);
  const muted = rgb(0.38, 0.45, 0.55);

  page.drawRectangle({ x: 0, y: 742, width: 595, height: 100, color: rgb(0.06, 0.16, 0.26) });
  page.drawText('CLICKFLOW MOCK INVOICE', { x: 48, y: 790, size: 20, font: bold, color: rgb(1, 1, 1) });
  page.drawText('Test fixture — not a real financial document', { x: 48, y: 768, size: 10, font, color: rgb(0.72, 0.82, 0.9) });

  page.drawText(meta.invoiceNo, { x: 48, y: 690, size: 26, font: bold, color: ink });
  page.drawText(`Vendor: ${meta.vendor}`, { x: 48, y: 650, size: 12, font, color: ink });
  page.drawText(`Issue date: ${meta.issueDate}`, { x: 48, y: 630, size: 12, font, color: ink });
  page.drawText(`Currency: ${meta.currency}`, { x: 48, y: 610, size: 12, font, color: ink });
  page.drawText(`Catalog page: ${meta.page}`, { x: 48, y: 590, size: 12, font, color: muted });

  page.drawRectangle({ x: 48, y: 520, width: 499, height: 36, color: rgb(0.92, 0.95, 0.98) });
  page.drawText('Description', { x: 60, y: 533, size: 11, font: bold, color: ink });
  page.drawText('Amount', { x: 470, y: 533, size: 11, font: bold, color: ink });
  page.drawText('Industrial parts and field services', { x: 60, y: 490, size: 11, font, color: ink });
  page.drawText(`${meta.currency} ${meta.amount}`, { x: 452, y: 490, size: 11, font: bold, color: ink });
  page.drawLine({ start: { x: 48, y: 466 }, end: { x: 547, y: 466 }, thickness: 1, color: rgb(0.8, 0.85, 0.9) });
  page.drawText('TOTAL DUE', { x: 60, y: 440, size: 12, font: bold, color: ink });
  page.drawText(`${meta.currency} ${meta.amount}`, { x: 442, y: 440, size: 14, font: bold, color: rgb(0.05, 0.45, 0.55) });

  page.drawText(`Checksum reference: ${meta.invoiceNo}-${meta.issueDate}-${meta.amount}`, {
    x: 48,
    y: 120,
    size: 9,
    font,
    color: muted,
  });
  page.drawText('Generated locally by mock-portal for ClickFlow E2E verification.', {
    x: 48,
    y: 100,
    size: 9,
    font,
    color: muted,
  });

  const bytes = await doc.save();
  pdfCache.set(meta.invoiceNo, bytes);
  return bytes;
}
