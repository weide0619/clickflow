import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDb, migrateDatabase, type AppDb } from '@/db/client';

export interface TestContext {
  db: AppDb;
  dbPath: string;
  dir: string;
  cleanup: () => void;
}

export function createTestDb(): TestContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clickflow-test-'));
  const dbPath = path.join(dir, 'clickflow.db');
  const db = createDb(dbPath);
  migrateDatabase(db);
  return {
    db,
    dbPath,
    dir,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // already closed
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
