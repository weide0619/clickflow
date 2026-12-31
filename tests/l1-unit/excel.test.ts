import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { ExcelValidationError, parseFormWorkbook, writeFormInputWorkbook } from '@/engine/excel';

const tempDirs: string[] = [];

function tempWorkbookPath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clickflow-excel-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

async function writeRawWorkbook(filePath: string, rows: unknown[][]): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  for (const row of rows) sheet.addRow(row);
  await workbook.xlsx.writeFile(filePath);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('form workbook validation', () => {
  it('parses the generated 30-row demo workbook with ORD-2026-0001..0030', async () => {
    const rows = await parseFormWorkbook(path.join(process.cwd(), 'demo-data', 'form_batch_30rows.xlsx'));
    expect(rows).toHaveLength(30);
    expect(rows[0]?.businessKey).toBe('ORD-2026-0001');
    expect(rows[29]?.businessKey).toBe('ORD-2026-0030');
    expect(rows.every((row) => Number(row.amount) > 0)).toBe(true);
    expect(rows[0]?.sourceRow).toBe(2);
  });

  it('supports header aliases and skips blank rows', async () => {
    const file = tempWorkbookPath('aliases.xlsx');
    await writeRawWorkbook(file, [
      ['Key', 'Customer', 'Amount', 'Note'],
      ['ORD-2026-0001', 'Acme', '120.50', 'first'],
      [null, null, null, null],
      ['ORD-2026-0002', 'Blue Harbor', '99', 'second'],
    ]);
    const rows = await parseFormWorkbook(file);
    expect(rows).toEqual([
      { businessKey: 'ORD-2026-0001', customerName: 'Acme', amount: '120.50', notes: 'first', sourceRow: 2 },
      { businessKey: 'ORD-2026-0002', customerName: 'Blue Harbor', amount: '99', notes: 'second', sourceRow: 4 },
    ]);
  });

  it('rejects duplicate business keys with the original row numbers', async () => {
    const file = tempWorkbookPath('dupes.xlsx');
    await writeRawWorkbook(file, [
      ['business_key', 'customer_name', 'amount', 'notes'],
      ['ORD-2026-0001', 'Acme', '10.00', ''],
      ['ORD-2026-0001', 'Acme again', '20.00', ''],
    ]);
    try {
      await parseFormWorkbook(file);
      throw new Error('expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ExcelValidationError);
      const issues = (error as ExcelValidationError).issues;
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ row: 3, column: 'businessKey' });
      expect(issues[0]?.message).toMatch(/Duplicate business_key/);
    }
  });

  it('rejects missing headers, invalid amounts and empty keys', async () => {
    const missingHeaderFile = tempWorkbookPath('missing-header.xlsx');
    await writeRawWorkbook(missingHeaderFile, [['business_key', 'amount'], ['ORD-2026-0001', '10.00']]);
    await expect(parseFormWorkbook(missingHeaderFile)).rejects.toMatchObject({ issues: [{ column: 'customerName' }] });

    const badRowsFile = tempWorkbookPath('bad-rows.xlsx');
    await writeRawWorkbook(badRowsFile, [
      ['business_key', 'customer_name', 'amount', 'notes'],
      ['ORD-2026-0001', 'Acme', '0', ''],
      ['ORD-2026-0002', 'Acme', '12.345', ''],
      ['', 'No key', '15.00', ''],
      ['bad key!', 'Bad key', '15.00', ''],
    ]);
    try {
      await parseFormWorkbook(badRowsFile);
      throw new Error('expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ExcelValidationError);
      const issues = (error as ExcelValidationError).issues;
      expect(issues.map((issue) => `${issue.row}:${issue.column}`)).toEqual([
        '2:amount',
        '3:amount',
        '4:businessKey',
        '5:businessKey',
      ]);
    }
  });

  it('rejects an empty workbook', async () => {
    const file = tempWorkbookPath('empty.xlsx');
    await writeRawWorkbook(file, [['business_key', 'customer_name', 'amount', 'notes']]);
    await expect(parseFormWorkbook(file)).rejects.toBeInstanceOf(ExcelValidationError);
  });

  it('writes a round-trippable input workbook', async () => {
    const file = tempWorkbookPath('roundtrip.xlsx');
    await writeFormInputWorkbook(file, [
      { businessKey: 'ORD-2026-0001', customerName: 'Acme', amount: '120.50', notes: 'note' },
    ]);
    const rows = await parseFormWorkbook(file);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ businessKey: 'ORD-2026-0001', amount: '120.50' });
  });
});
