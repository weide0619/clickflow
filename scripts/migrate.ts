import { createDb } from '../src/db/client';
import { migrateDatabase } from '../src/db/client';

const db = createDb();
try {
  const result = migrateDatabase(db);
  console.log(`[db:migrate] ${result.applied.length} migration(s) applied to ${db.path}: ${result.applied.join(', ')}`);
} finally {
  db.close();
}
