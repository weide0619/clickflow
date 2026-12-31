import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ActionTaken, BatchStatus, ItemStatus, RunMode, RunStatus, ScenarioId } from '@/core/types';

export const batches = sqliteTable('batches', {
  id: text('id').primaryKey(),
  scenarioId: text('scenario_id', { enum: ['excel-to-form', 'invoice-collector'] as const }).$type<ScenarioId>().notNull(),
  inputSource: text('input_source').notNull(),
  status: text('status', { enum: ['RUNNING', 'NEEDS_RECOVERY', 'COMPLETED', 'FAILED'] as const })
    .$type<BatchStatus>()
    .notNull(),
  totalItems: integer('total_items').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  completedAt: integer('completed_at'),
});

/**
 * Batch-scoped idempotency ledger. The composite primary key
 * (batch_id, business_key) is the heart of the design: a recovery run is a
 * NEW run, but it shares the same batch_items rows, so it can never submit
 * the same business key twice.
 */
export const batchItems = sqliteTable(
  'batch_items',
  {
    batchId: text('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    businessKey: text('business_key').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status', { enum: ['PENDING', 'SUBMITTING', 'SUCCESS', 'FAILED', 'UNKNOWN', 'SKIPPED'] as const })
      .$type<ItemStatus>()
      .notNull()
      .default('PENDING'),
    remoteReceiptId: text('remote_receipt_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    lastScreenshotPath: text('last_screenshot_path'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.batchId, table.businessKey] }),
    index('idx_batch_items_batch_status').on(table.batchId, table.status),
  ],
);

export const runs = sqliteTable(
  'runs',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    runMode: text('run_mode', { enum: ['INITIAL', 'RECOVERY'] as const }).$type<RunMode>().notNull(),
    status: text('status', { enum: ['RUNNING', 'COMPLETED', 'NEEDS_RECOVERY', 'FAILED'] as const })
      .$type<RunStatus>()
      .notNull(),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at'),
    durationMs: integer('duration_ms'),
  },
  (table) => [index('idx_runs_batch').on(table.batchId, table.startedAt)],
);

export const runItems = sqliteTable(
  'run_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    batchId: text('batch_id').notNull(),
    businessKey: text('business_key').notNull(),
    actionTaken: text('action_taken').$type<ActionTaken>().notNull(),
    durationMs: integer('duration_ms'),
    screenshotPath: text('screenshot_path'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_run_items_run').on(table.runId, table.id), index('idx_run_items_batch').on(table.batchId)],
);

export const runSteps = sqliteTable(
  'run_steps',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    level: text('level', { enum: ['INFO', 'WARN', 'ERROR', 'SUCCESS'] as const }).notNull(),
    message: text('message').notNull(),
    timestamp: integer('timestamp').notNull(),
  },
  (table) => [index('idx_run_steps_run').on(table.runId, table.id)],
);

export const faultEvents = sqliteTable(
  'fault_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: text('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    faultType: text('fault_type').notNull(),
    detail: text('detail').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_fault_events_batch').on(table.batchId)],
);

export const reconciliationReports = sqliteTable(
  'reconciliation_reports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: text('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    reportJson: text('report_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_reports_batch').on(table.batchId, table.id)],
);

export type BatchRow = typeof batches.$inferSelect;
export type BatchItemRow = typeof batchItems.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type RunItemRow = typeof runItems.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;
export type FaultEventRow = typeof faultEvents.$inferSelect;
export type ReconciliationReportRow = typeof reconciliationReports.$inferSelect;
