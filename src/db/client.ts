import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

export type DbClient = BetterSQLite3Database<typeof schema>;
export type DbTransaction = Parameters<Parameters<DbClient['transaction']>[0]>[0];

export interface AppDb {
  sqlite: Database.Database;
  orm: DbClient;
  path: string;
  close: () => void;
}

export function defaultDbPath(): string {
  return process.env.CLICKFLOW_DB_PATH ?? path.join(process.cwd(), 'data', 'clickflow.db');
}

export function createDb(dbPath: string = defaultDbPath()): AppDb {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(/*turbopackIgnore: true*/ dbPath)), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  if (dbPath !== ':memory:') sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  const orm = drizzle(sqlite, { schema });
  return {
    sqlite,
    orm,
    path: dbPath,
    close: () => {
      if (sqlite.open) sqlite.close();
    },
  };
}

export function migrateDatabase(db: AppDb): { applied: string[] } {
  const dir = path.resolve(process.cwd(), 'src', 'db', 'migrations');
  if (!fs.existsSync(dir)) throw new Error(`Migrations directory not found: ${dir}`);
  db.sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);
  const files = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const record = db.sqlite.prepare(
    'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?) ON CONFLICT(version) DO UPDATE SET applied_at = excluded.applied_at',
  );
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const run = db.sqlite.transaction(() => {
      db.sqlite.exec(sql);
      record.run(file, Date.now());
    });
    run();
  }
  return { applied: files };
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; cause?: { code?: string } };
  const code = candidate.code ?? candidate.cause?.code ?? '';
  return code.startsWith('SQLITE_CONSTRAINT');
}
