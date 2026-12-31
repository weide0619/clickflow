import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { AppError } from '@/core/errors';
import type { FormItemPayload, FormRowInput } from '@/core/types';
import type { BatchItemRow, BatchRow } from '@/db/schema';

export interface ExcelIssue {
  row: number;
  column: string;
  message: string;
}

export class ExcelValidationError extends Error {
  readonly issues: ExcelIssue[];
  constructor(issues: ExcelIssue[]) {
    super(`Excel validation failed: ${issues[0]?.message ?? 'invalid input'}`);
    this.name = 'ExcelValidationError';
    this.issues = issues;
  }
}

const HEADER_ALIASES: Record<string, keyof typeof CANONICAL> = {
  business_key: 'businessKey',
  businesskey: 'businessKey',
  key: 'businessKey',
  customer_name: 'customerName',
  customername: 'customerName',
  customer: 'customerName',
  amount: 'amount',
  notes: 'notes',
  note: 'notes',
};

const CANONICAL = {
  businessKey: 'businessKey',
  customerName: 'customerName',
  amount: 'amount',
  notes: 'notes',
} as const;

function cellToString(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result != null) return cellToString(value.result as ExcelJS.CellValue);
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('').trim();
    }
  }
  return String(value).trim();
}

function normalizeHeader(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/**
 * Strictly parses the excel-to-form workbook. Header aliases are mapped to
 * canonical fields; duplicate business keys, empty values and malformed
 * amounts are reported with original Excel row numbers.
 */
export async function parseFormWorkbook(filePath: string): Promise<FormRowInput[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ExcelValidationError([{ row: 1, column: 'sheet', message: 'Workbook has no worksheet' }]);

  const columnMap = new Map<number, keyof typeof CANONICAL>();
  const headerRow = sheet.getRow(1);
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const header = normalizeHeader(cellToString(cell.value));
    const canonical = HEADER_ALIASES[header];
    if (canonical) columnMap.set(colNumber, canonical);
  });

  const required: Array<keyof typeof CANONICAL> = ['businessKey', 'customerName', 'amount'];
  const found = new Set(columnMap.values());
  const missingHeaders = required.filter((field) => !found.has(field));
  if (missingHeaders.length > 0) {
    throw new ExcelValidationError(
      missingHeaders.map((field) => ({ row: 1, column: field, message: `Missing required header: ${field}` })),
    );
  }

  const issues: ExcelIssue[] = [];
  const rows: FormRowInput[] = [];
  const seenKeys = new Map<string, number>();

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values: Record<string, string> = { businessKey: '', customerName: '', amount: '', notes: '' };
    let hasAnyValue = false;
    for (const [colNumber, field] of columnMap) {
      const text = cellToString(row.getCell(colNumber).value);
      values[field] = text;
      if (text) hasAnyValue = true;
    }
    if (!hasAnyValue) continue;

    const businessKey = values.businessKey ?? '';
    const customerName = values.customerName ?? '';
    const amount = values.amount ?? '';
    const notes = values.notes ?? '';

    if (!businessKey) issues.push({ row: rowNumber, column: 'businessKey', message: 'business_key is required' });
    else if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(businessKey)) {
      issues.push({ row: rowNumber, column: 'businessKey', message: `Invalid business_key "${businessKey}"` });
    }
    if (businessKey) {
      const previous = seenKeys.get(businessKey);
      if (previous !== undefined) {
        issues.push({
          row: rowNumber,
          column: 'businessKey',
          message: `Duplicate business_key "${businessKey}" (first seen on row ${previous})`,
        });
      } else {
        seenKeys.set(businessKey, rowNumber);
      }
    }
    if (!customerName) issues.push({ row: rowNumber, column: 'customerName', message: 'customer_name is required' });
    if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
      issues.push({ row: rowNumber, column: 'amount', message: `amount "${amount}" must be a positive number with up to 2 decimals` });
    } else if (Number(amount) <= 0) {
      issues.push({ row: rowNumber, column: 'amount', message: 'amount must be greater than zero' });
    }
    if (issues.length > 0) continue;

    rows.push({ businessKey, customerName, amount, notes, sourceRow: rowNumber });
  }

  if (rows.length === 0 && issues.length === 0) {
    throw new ExcelValidationError([{ row: 2, column: 'sheet', message: 'Workbook contains no data rows' }]);
  }
  if (issues.length > 0) throw new ExcelValidationError(issues);
  return rows;
}

export function formPayloadToInput(payload: FormItemPayload): FormRowInput {
  return {
    businessKey: payload.businessKey,
    customerName: payload.customerName,
    amount: payload.amount,
    notes: payload.notes ?? '',
    sourceRow: payload.sourceRow ?? 0,
  };
}

/** Writes the 30-row demo input workbook with realistic order-entry data. */
export async function writeFormInputWorkbook(filePath: string, rows: Array<Omit<FormRowInput, 'sourceRow'>>): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Service Entries');
  sheet.columns = [
    { header: 'business_key', key: 'businessKey', width: 20 },
    { header: 'customer_name', key: 'customerName', width: 34 },
    { header: 'amount', key: 'amount', width: 14 },
    { header: 'notes', key: 'notes', width: 44 },
  ];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102A43' } };
  for (const row of rows) sheet.addRow(row);
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.getColumn(3).numFmt = '@';
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  await workbook.xlsx.writeFile(filePath);
}

/** Writes form_batch_result.xlsx with final status, remote receipt and reconciliation flag. */
export async function writeFormResultWorkbook(
  filePath: string,
  batch: BatchRow,
  items: BatchItemRow[],
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ClickFlow';
  const sheet = workbook.addWorksheet('Batch Result');
  sheet.columns = [
    { header: 'business_key', key: 'businessKey', width: 20 },
    { header: 'customer_name', key: 'customerName', width: 32 },
    { header: 'amount', key: 'amount', width: 14 },
    { header: 'notes', key: 'notes', width: 38 },
    { header: 'final_status', key: 'status', width: 14 },
    { header: 'remote_receipt_id', key: 'receiptId', width: 20 },
    { header: 'attempts', key: 'attempts', width: 10 },
    { header: 'reconciled', key: 'reconciled', width: 12 },
    { header: 'last_error', key: 'lastError', width: 46 },
  ];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102A43' } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const sorted = [...items].sort((a, b) => {
    const pa = JSON.parse(a.payloadJson) as FormItemPayload;
    const pb = JSON.parse(b.payloadJson) as FormItemPayload;
    return (pa.sourceRow ?? 0) - (pb.sourceRow ?? 0) || a.businessKey.localeCompare(b.businessKey);
  });

  for (const item of sorted) {
    const payload = JSON.parse(item.payloadJson) as FormItemPayload;
    const row = sheet.addRow({
      businessKey: item.businessKey,
      customerName: payload.customerName,
      amount: payload.amount,
      notes: payload.notes ?? '',
      status: item.status,
      receiptId: item.remoteReceiptId ?? '',
      attempts: item.attempts,
      reconciled: payload.reconciled === true ? 'YES' : '',
      lastError: item.lastError ?? '',
    });
    const statusCell = row.getCell('status');
    const fill =
      item.status === 'SUCCESS'
        ? 'FFD1FAE5'
        : item.status === 'UNKNOWN'
          ? 'FFFEF3C7'
          : item.status === 'FAILED'
            ? 'FFFEE2E2'
            : 'FFE2E8F0';
    statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    statusCell.font = { bold: true };
  }

  const meta = workbook.addWorksheet('Metadata');
  meta.addRows([
    ['batch_id', batch.id],
    ['scenario_id', batch.scenarioId],
    ['input_source', batch.inputSource],
    ['final_batch_status', batch.status],
    ['total_items', batch.totalItems],
    ['generated_at', new Date().toISOString()],
  ]);
  meta.getColumn(1).font = { bold: true };

  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  await workbook.xlsx.writeFile(filePath);
}

export function assertWorkbookReadable(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    throw new AppError('NOT_FOUND', 404, `Workbook not found: ${filePath}`);
  }
}
