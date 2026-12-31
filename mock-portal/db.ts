import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { PortalRecord } from '../src/core/types';

export interface CreateRecordInput {
  businessKey: string;
  customerName: string;
  amount: string;
  notes?: string;
  outcome: 'WRITTEN' | 'DROPPED_AFTER_WRITE';
}

/**
 * Standalone SQLite database for the mock ERP portal. Kept separate from the
 * ClickFlow database so reconciliation cross-checks two independent stores.
 *
 * `records` deliberately does NOT enforce UNIQUE(business_key): a real legacy
 * form portal would accept duplicate submissions, which is exactly the
 * duplicate-write risk ClickFlow's UNKNOWN/reconcile protocol prevents.
 */
export class PortalDatabase {
  readonly sqlite: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(/*turbopackIgnore: true*/ dbPath)), { recursive: true });
    }
    this.sqlite = new Database(dbPath);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('busy_timeout = 5000');
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS portal_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        receipt_id TEXT NOT NULL UNIQUE,
        business_key TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        amount TEXT NOT NULL,
        notes TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_portal_records_business_key ON records(business_key);
      CREATE TABLE IF NOT EXISTS write_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_key TEXT NOT NULL,
        outcome TEXT NOT NULL,
        receipt_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS download_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no TEXT NOT NULL,
        downloaded_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_portal_downloads_invoice ON download_events(invoice_no);
    `);
    this.sqlite
      .prepare("INSERT OR IGNORE INTO portal_meta (key, value) VALUES ('next_receipt', '1')")
      .run();
  }

  close(): void {
    if (this.sqlite.open) this.sqlite.close();
  }

  reset(): void {
    this.sqlite.transaction(() => {
      this.sqlite.exec('DELETE FROM records; DELETE FROM write_attempts; DELETE FROM download_events;');
      this.sqlite.exec("DELETE FROM sqlite_sequence WHERE name IN ('records', 'write_attempts', 'download_events')");
      this.sqlite.prepare("UPDATE portal_meta SET value = '1' WHERE key = 'next_receipt'").run();
    })();
  }

  logAttempt(businessKey: string, outcome: string, receiptId: string | null = null): void {
    this.sqlite
      .prepare('INSERT INTO write_attempts (business_key, outcome, receipt_id, created_at) VALUES (?, ?, ?, ?)')
      .run(businessKey, outcome, receiptId, Date.now());
  }

  createRecord(input: CreateRecordInput): PortalRecord {
    const run = this.sqlite.transaction((): PortalRecord => {
      const nextRow = this.sqlite.prepare("SELECT value FROM portal_meta WHERE key = 'next_receipt'").get() as
        | { value: string }
        | undefined;
      const next = Number(nextRow?.value ?? '1');
      const receiptId = `RCP-${String(next).padStart(4, '0')}`;
      const createdAt = Date.now();
      const inserted = this.sqlite
        .prepare(
          `INSERT INTO records (receipt_id, business_key, customer_name, amount, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(receiptId, input.businessKey, input.customerName, input.amount, input.notes ?? null, createdAt);
      this.sqlite.prepare("UPDATE portal_meta SET value = ? WHERE key = 'next_receipt'").run(String(next + 1));
      this.logAttempt(input.businessKey, input.outcome, receiptId);
      return {
        id: Number(inserted.lastInsertRowid),
        receiptId,
        businessKey: input.businessKey,
        customerName: input.customerName,
        amount: input.amount,
        createdAt,
      };
    });
    return run();
  }

  listRecords(): PortalRecord[] {
    const rows = this.sqlite
      .prepare('SELECT id, receipt_id, business_key, customer_name, amount, created_at FROM records ORDER BY id ASC')
      .all() as Array<{
      id: number;
      receipt_id: string;
      business_key: string;
      customer_name: string;
      amount: string;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      receiptId: row.receipt_id,
      businessKey: row.business_key,
      customerName: row.customer_name,
      amount: row.amount,
      createdAt: row.created_at,
    }));
  }

  findByBusinessKey(businessKey: string): PortalRecord[] {
    return this.listRecords().filter((record) => record.businessKey === businessKey);
  }

  listAttempts(): Array<{ id: number; businessKey: string; outcome: string; receiptId: string | null; createdAt: number }> {
    const rows = this.sqlite
      .prepare('SELECT id, business_key, outcome, receipt_id, created_at FROM write_attempts ORDER BY id ASC')
      .all() as Array<{ id: number; business_key: string; outcome: string; receipt_id: string | null; created_at: number }>;
    return rows.map((row) => ({
      id: row.id,
      businessKey: row.business_key,
      outcome: row.outcome,
      receiptId: row.receipt_id,
      createdAt: row.created_at,
    }));
  }

  logDownload(invoiceNo: string): void {
    this.sqlite
      .prepare('INSERT INTO download_events (invoice_no, downloaded_at) VALUES (?, ?)')
      .run(invoiceNo, Date.now());
  }

  downloadCounts(): Record<string, number> {
    const rows = this.sqlite
      .prepare('SELECT invoice_no, COUNT(*) AS count FROM download_events GROUP BY invoice_no ORDER BY invoice_no')
      .all() as Array<{ invoice_no: string; count: number }>;
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.invoice_no] = row.count;
    return counts;
  }

  listDownloadEvents(): Array<{ id: number; invoiceNo: string; downloadedAt: number }> {
    const rows = this.sqlite.prepare('SELECT id, invoice_no, downloaded_at FROM download_events ORDER BY id').all() as Array<{
      id: number;
      invoice_no: string;
      downloaded_at: number;
    }>;
    return rows.map((row) => ({ id: row.id, invoiceNo: row.invoice_no, downloadedAt: row.downloaded_at }));
  }
}
