import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { AppError } from '@/core/errors';
import type {
  ActionTaken,
  BatchStatus,
  FormItemPayload,
  InvoiceItemPayload,
  ItemStatus,
  ReconciliationReport,
  RunMode,
  RunStatus,
  ScenarioId,
} from '@/core/types';
import type { AppDb, DbClient } from '@/db/client';
import {
  batchItems,
  batches,
  faultEvents,
  reconciliationReports,
  runItems,
  runSteps,
  runs,
  type BatchItemRow,
  type BatchRow,
  type FaultEventRow,
  type RunItemRow,
  type RunRow,
  type RunStepRow,
} from '@/db/schema';

export interface NewBatchItem {
  businessKey: string;
  payloadJson: string;
}

export interface BatchDetail {
  batch: BatchRow;
  items: BatchItemRow[];
  runs: RunRow[];
  runItems: RunItemRow[];
  steps: RunStepRow[];
  faultEvents: FaultEventRow[];
  latestReport: ReconciliationReport | null;
  reports: Array<{ id: number; runId: string; report: ReconciliationReport; createdAt: number }>;
}

export function createBatch(
  db: DbClient,
  input: { scenarioId: ScenarioId; inputSource: string; items: NewBatchItem[] },
): BatchRow {
  const now = Date.now();
  const id = randomUUID();
  db.transaction(
    (tx) => {
      tx.insert(batches)
        .values({
          id,
          scenarioId: input.scenarioId,
          inputSource: input.inputSource,
          status: 'RUNNING',
          totalItems: input.items.length,
          createdAt: now,
          completedAt: null,
        })
        .run();
      if (input.items.length > 0) {
        tx.insert(batchItems)
          .values(
            input.items.map((item) => ({
              batchId: id,
              businessKey: item.businessKey,
              payloadJson: item.payloadJson,
              status: 'PENDING' as const,
              remoteReceiptId: null,
              attempts: 0,
              lastError: null,
              lastScreenshotPath: null,
              updatedAt: now,
            })),
          )
          .run();
      }
    },
    { behavior: 'immediate' },
  );
  const batch = db.select().from(batches).where(eq(batches.id, id)).get();
  if (!batch) throw new Error('Batch creation failed');
  return batch;
}

/**
 * Atomically claims the batch for a run. `BEGIN IMMEDIATE` plus the active-run
 * check makes concurrent starts for the same batch impossible: the second
 * caller observes the RUNNING run and receives 409 BATCH_ALREADY_RUNNING.
 */
export function beginRun(db: DbClient, batchId: string, requestedMode?: RunMode): RunRow {
  const now = Date.now();
  return db.transaction(
    (tx): RunRow => {
      const batch = tx.select().from(batches).where(eq(batches.id, batchId)).get();
      if (!batch) throw new AppError('NOT_FOUND', 404, 'Batch not found', { batchId });
      if (batch.status === 'COMPLETED') {
        throw new AppError('BATCH_ALREADY_COMPLETED', 409, 'Batch is already completed; start a new batch instead', {
          batchId,
        });
      }

      const active = tx
        .select()
        .from(runs)
        .where(and(eq(runs.batchId, batchId), eq(runs.status, 'RUNNING')))
        .get();
      if (active) {
        throw new AppError('BATCH_ALREADY_RUNNING', 409, 'A run is already active for this batch', {
          batchId,
          activeRunId: active.id,
        });
      }

      const existingRuns = tx.select({ id: runs.id }).from(runs).where(eq(runs.batchId, batchId)).all();
      const mode: RunMode = requestedMode ?? (existingRuns.length === 0 ? 'INITIAL' : 'RECOVERY');
      const runId = randomUUID();
      tx.insert(runs)
        .values({ id: runId, batchId, runMode: mode, status: 'RUNNING', startedAt: now, finishedAt: null, durationMs: null })
        .run();
      tx.update(batches).set({ status: 'RUNNING', completedAt: null }).where(eq(batches.id, batchId)).run();
      const run = tx.select().from(runs).where(eq(runs.id, runId)).get();
      if (!run) throw new Error('Run creation failed');
      return run;
    },
    { behavior: 'immediate' },
  );
}

export function finishRun(
  db: DbClient,
  input: { runId: string; batchId: string; status: RunStatus; durationMs: number; now?: number },
): void {
  const now = input.now ?? Date.now();
  db.transaction(
    (tx) => {
      tx.update(runs)
        .set({ status: input.status, finishedAt: now, durationMs: input.durationMs })
        .where(eq(runs.id, input.runId))
        .run();
      const batchStatus: BatchStatus = input.status === 'COMPLETED' ? 'COMPLETED' : 'NEEDS_RECOVERY';
      tx.update(batches)
        .set({ status: batchStatus, completedAt: batchStatus === 'COMPLETED' ? now : null })
        .where(eq(batches.id, input.batchId))
        .run();
    },
    { behavior: 'immediate' },
  );
}

export function getBatch(db: DbClient, batchId: string): BatchRow | null {
  return db.select().from(batches).where(eq(batches.id, batchId)).get() ?? null;
}

export function requireBatch(db: DbClient, batchId: string): BatchRow {
  const batch = getBatch(db, batchId);
  if (!batch) throw new AppError('NOT_FOUND', 404, 'Batch not found', { batchId });
  return batch;
}

export function listBatchItems(db: DbClient, batchId: string): BatchItemRow[] {
  return db.select().from(batchItems).where(eq(batchItems.batchId, batchId)).orderBy(asc(batchItems.businessKey)).all();
}

export function getBatchItem(db: DbClient, batchId: string, businessKey: string): BatchItemRow | null {
  return (
    db
      .select()
      .from(batchItems)
      .where(and(eq(batchItems.batchId, batchId), eq(batchItems.businessKey, businessKey)))
      .get() ?? null
  );
}

export function markItemSubmitting(db: DbClient, batchId: string, businessKey: string, now: number = Date.now()): void {
  const updated = db
    .update(batchItems)
    .set({
      status: 'SUBMITTING',
      attempts: sql`${batchItems.attempts} + 1`,
      lastError: null,
      updatedAt: now,
    })
    .where(and(eq(batchItems.batchId, batchId), eq(batchItems.businessKey, businessKey)))
    .run();
  if (updated.changes !== 1) {
    throw new AppError('NOT_FOUND', 404, 'Batch item not found', { batchId, businessKey });
  }
}

export function mergeItemPayload<T extends object>(payloadJson: string, patch: Partial<T>): string {
  let current: Record<string, unknown> = {};
  try {
    current = JSON.parse(payloadJson) as Record<string, unknown>;
  } catch {
    current = {};
  }
  return JSON.stringify({ ...current, ...patch });
}

export function completeItem(
  db: DbClient,
  input: {
    batchId: string;
    businessKey: string;
    receiptId: string;
    payloadPatch: Partial<FormItemPayload & InvoiceItemPayload>;
    now?: number;
  },
): void {
  const now = input.now ?? Date.now();
  db.transaction(
    (tx) => {
      const item = tx
        .select()
        .from(batchItems)
        .where(and(eq(batchItems.batchId, input.batchId), eq(batchItems.businessKey, input.businessKey)))
        .get();
      if (!item) throw new AppError('NOT_FOUND', 404, 'Batch item not found', { businessKey: input.businessKey });
      tx.update(batchItems)
        .set({
          status: 'SUCCESS',
          remoteReceiptId: input.receiptId,
          payloadJson: mergeItemPayload(item.payloadJson, input.payloadPatch),
          lastError: null,
          updatedAt: now,
        })
        .where(and(eq(batchItems.batchId, input.batchId), eq(batchItems.businessKey, input.businessKey)))
        .run();
    },
    { behavior: 'immediate' },
  );
}

export function markItemFailed(
  db: DbClient,
  input: { batchId: string; businessKey: string; error: string; screenshotPath?: string | null; now?: number },
): void {
  db.update(batchItems)
    .set({
      status: 'FAILED',
      lastError: input.error,
      lastScreenshotPath: input.screenshotPath ?? null,
      updatedAt: input.now ?? Date.now(),
    })
    .where(and(eq(batchItems.batchId, input.batchId), eq(batchItems.businessKey, input.businessKey)))
    .run();
}

export function markItemUnknown(
  db: DbClient,
  input: { batchId: string; businessKey: string; error: string; screenshotPath?: string | null; now?: number },
): void {
  db.update(batchItems)
    .set({
      status: 'UNKNOWN',
      lastError: input.error,
      lastScreenshotPath: input.screenshotPath ?? null,
      updatedAt: input.now ?? Date.now(),
    })
    .where(and(eq(batchItems.batchId, input.batchId), eq(batchItems.businessKey, input.businessKey)))
    .run();
}

export function resetItemToPending(
  db: DbClient,
  input: { batchId: string; businessKey: string; reason: string; now?: number },
): void {
  db.update(batchItems)
    .set({ status: 'PENDING', lastError: input.reason, updatedAt: input.now ?? Date.now() })
    .where(and(eq(batchItems.batchId, input.batchId), eq(batchItems.businessKey, input.businessKey)))
    .run();
}

export function recordRunItem(
  db: DbClient,
  input: {
    runId: string;
    batchId: string;
    businessKey: string;
    actionTaken: ActionTaken;
    durationMs?: number | null;
    screenshotPath?: string | null;
    now?: number;
  },
): void {
  db.insert(runItems)
    .values({
      runId: input.runId,
      batchId: input.batchId,
      businessKey: input.businessKey,
      actionTaken: input.actionTaken,
      durationMs: input.durationMs ?? null,
      screenshotPath: input.screenshotPath ?? null,
      createdAt: input.now ?? Date.now(),
    })
    .run();
}

export function logStep(
  db: DbClient,
  runId: string,
  level: 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS',
  message: string,
  timestamp: number = Date.now(),
): void {
  db.insert(runSteps).values({ runId, level, message, timestamp }).run();
}

export function recordFaultEvent(
  db: DbClient,
  input: { batchId: string; runId: string; faultType: string; detail: string; now?: number },
): void {
  db.insert(faultEvents)
    .values({
      batchId: input.batchId,
      runId: input.runId,
      faultType: input.faultType,
      detail: input.detail,
      createdAt: input.now ?? Date.now(),
    })
    .run();
}

export function countFaultEvents(db: DbClient, batchId: string): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(faultEvents)
    .where(eq(faultEvents.batchId, batchId))
    .get();
  return Number(row?.count ?? 0);
}

export function saveReport(
  db: DbClient,
  input: { batchId: string; runId: string; report: ReconciliationReport },
): void {
  db.insert(reconciliationReports)
    .values({
      batchId: input.batchId,
      runId: input.runId,
      reportJson: JSON.stringify(input.report),
      createdAt: input.report.generated_at,
    })
    .run();
}

export function listRuns(db: DbClient, batchId: string): RunRow[] {
  return db.select().from(runs).where(eq(runs.batchId, batchId)).orderBy(asc(runs.startedAt), asc(runs.id)).all();
}

export function listRunItems(db: DbClient, batchId: string): RunItemRow[] {
  return db.select().from(runItems).where(eq(runItems.batchId, batchId)).orderBy(asc(runItems.id)).all();
}

export function listRunItemsForRun(db: DbClient, runId: string): RunItemRow[] {
  return db.select().from(runItems).where(eq(runItems.runId, runId)).orderBy(asc(runItems.id)).all();
}

export function listSteps(db: DbClient, batchId: string): RunStepRow[] {
  const rows = db
    .select({ step: runSteps })
    .from(runSteps)
    .innerJoin(runs, eq(runSteps.runId, runs.id))
    .where(eq(runs.batchId, batchId))
    .orderBy(asc(runSteps.id))
    .all();
  return rows.map((row) => row.step);
}

export function listFaultEvents(db: DbClient, batchId: string): FaultEventRow[] {
  return db.select().from(faultEvents).where(eq(faultEvents.batchId, batchId)).orderBy(asc(faultEvents.id)).all();
}

export function listReports(
  db: DbClient,
  batchId: string,
): Array<{ id: number; runId: string; report: ReconciliationReport; createdAt: number }> {
  return db
    .select()
    .from(reconciliationReports)
    .where(eq(reconciliationReports.batchId, batchId))
    .orderBy(asc(reconciliationReports.id))
    .all()
    .map((row) => ({
      id: row.id,
      runId: row.runId,
      report: JSON.parse(row.reportJson) as ReconciliationReport,
      createdAt: row.createdAt,
    }));
}

export function getBatchDetail(db: DbClient, batchId: string): BatchDetail {
  const batch = requireBatch(db, batchId);
  const reports = listReports(db, batchId);
  return {
    batch,
    items: listBatchItems(db, batchId),
    runs: listRuns(db, batchId),
    runItems: listRunItems(db, batchId),
    steps: listSteps(db, batchId),
    faultEvents: listFaultEvents(db, batchId),
    latestReport: reports.length > 0 ? reports[reports.length - 1]!.report : null,
    reports,
  };
}

export function listRecentBatches(db: DbClient, limit = 20): BatchRow[] {
  return db.select().from(batches).orderBy(desc(batches.createdAt), desc(batches.id)).limit(limit).all();
}

/** Resets a running batch's state after an uncaught crash (used by execute wrappers). */
export function markBatchFailed(
  db: DbClient,
  input: { batchId: string; runId: string; durationMs: number; error: string; now?: number },
): void {
  const now = input.now ?? Date.now();
  logStep(db, input.runId, 'ERROR', `Run failed unexpectedly: ${input.error}`, now);
  finishRun(db, { runId: input.runId, batchId: input.batchId, status: 'FAILED', durationMs: input.durationMs, now });
}

/** Type helper for callers that build FormItemPayload rows. */
export function formPayload(row: Omit<FormItemPayload, 'receiptId' | 'remoteRecordId' | 'reconciled'>): string {
  return JSON.stringify(row);
}

/** Type helper for callers that build InvoiceItemPayload rows. */
export function invoicePayload(row: Omit<InvoiceItemPayload, 'filePath' | 'sha256' | 'bytes'>): string {
  return JSON.stringify(row);
}

export type { AppDb };
