-- ClickFlow v1 schema. Idempotent DDL so migrations can be replayed safely.

-- 1. Business batches: one logical task that may span several runs.
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL CHECK (scenario_id IN ('excel-to-form', 'invoice-collector')),
  input_source TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'NEEDS_RECOVERY', 'COMPLETED', 'FAILED')),
  total_items INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_batches_created ON batches(created_at);

-- 2. Batch-scoped item ledger. PRIMARY KEY (batch_id, business_key) makes
--    cross-run duplicate submissions impossible by construction.
CREATE TABLE IF NOT EXISTS batch_items (
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  business_key TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SUBMITTING', 'SUCCESS', 'FAILED', 'UNKNOWN', 'SKIPPED')),
  remote_receipt_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_screenshot_path TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (batch_id, business_key)
);
CREATE INDEX IF NOT EXISTS idx_batch_items_batch_status ON batch_items(batch_id, status);

-- 3. Every execution attempt (initial or recovery) gets its own run row.
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  run_mode TEXT NOT NULL CHECK (run_mode IN ('INITIAL', 'RECOVERY')),
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'NEEDS_RECOVERY', 'FAILED')),
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_runs_batch ON runs(batch_id, started_at);

-- 4. Per-run trace of what happened to each item.
CREATE TABLE IF NOT EXISTS run_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  business_key TEXT NOT NULL,
  action_taken TEXT NOT NULL,
  duration_ms INTEGER,
  screenshot_path TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_items_run ON run_items(run_id, id);
CREATE INDEX IF NOT EXISTS idx_run_items_batch ON run_items(batch_id);

-- 5. Step log streamed to the console.
CREATE TABLE IF NOT EXISTS run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR', 'SUCCESS')),
  message TEXT NOT NULL,
  timestamp INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_steps_run ON run_steps(run_id, id);

-- 6. Fault events actually observed (used by the reconciliation report).
CREATE TABLE IF NOT EXISTS fault_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  fault_type TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fault_events_batch ON fault_events(batch_id);

-- 7. Immutable reconciliation reports produced at the end of each run.
CREATE TABLE IF NOT EXISTS reconciliation_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_batch ON reconciliation_reports(batch_id, id);
