import path from 'node:path';
import { createDb, defaultDbPath, migrateDatabase, type AppDb } from './client';

type RuntimeGlobal = typeof globalThis & {
  __clickflowDb?: AppDb;
  __clickflowDbPath?: string;
};

const runtime = globalThis as RuntimeGlobal;

export function getDb(): AppDb {
  const dbPath = defaultDbPath();
  const existing = runtime.__clickflowDb;
  if (existing && existing.sqlite.open && runtime.__clickflowDbPath === dbPath) {
    return existing;
  }
  if (existing) {
    try {
      existing.close();
    } catch {
      // ignore hot reload close errors
    }
  }
  const db = createDb(dbPath);
  migrateDatabase(db);
  runtime.__clickflowDb = db;
  runtime.__clickflowDbPath = dbPath;
  return db;
}

export function artifactsRoot(): string {
  return process.env.CLICKFLOW_ARTIFACT_DIR ?? path.join(process.cwd(), 'data', 'artifacts');
}

export function portalBaseUrl(): string {
  return (process.env.CLICKFLOW_PORTAL_URL ?? 'http://127.0.0.1:4010').replace(/\/$/, '');
}
