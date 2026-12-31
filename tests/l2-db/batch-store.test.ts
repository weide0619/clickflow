import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@/core/errors';
import {
  beginRun,
  createBatch,
  finishRun,
  listBatchItems,
  listRuns,
  markItemSubmitting,
  completeItem,
} from '@/engine/store';
import { batchItems, runs } from '@/db/schema';
import { createTestDb, type TestContext } from '../helpers/test-db';

let ctx: TestContext;

beforeEach(() => {
  ctx = createTestDb();
});

afterEach(() => {
  ctx.cleanup();
});

function makeBatch() {
  return createBatch(ctx.db.orm, {
    scenarioId: 'excel-to-form',
    inputSource: 'unit-test',
    items: [
      { businessKey: 'ORD-2026-0001', payloadJson: JSON.stringify({ businessKey: 'ORD-2026-0001' }) },
      { businessKey: 'ORD-2026-0002', payloadJson: JSON.stringify({ businessKey: 'ORD-2026-0002' }) },
    ],
  });
}

describe('batch_items composite primary key', () => {
  it('rejects a duplicate (batch_id, business_key) even across runs', () => {
    const batch = makeBatch();
    expect(() =>
      ctx.db.sqlite
        .prepare(
          "INSERT INTO batch_items (batch_id, business_key, payload_json, status, attempts, updated_at) VALUES (?, ?, '{}', 'PENDING', 0, ?)",
        )
        .run(batch.id, 'ORD-2026-0001', Date.now()),
    ).toThrow(/UNIQUE constraint failed/);
    expect(listBatchItems(ctx.db.orm, batch.id)).toHaveLength(2);
  });

  it('allows the same business_key in a different batch', () => {
    const first = makeBatch();
    const second = makeBatch();
    expect(first.id).not.toBe(second.id);
    expect(listBatchItems(ctx.db.orm, first.id)).toHaveLength(2);
    expect(listBatchItems(ctx.db.orm, second.id)).toHaveLength(2);
    expect(
      (ctx.db.sqlite.prepare('SELECT COUNT(*) AS count FROM batch_items').get() as { count: number }).count,
    ).toBe(4);
  });
});

describe('run claim / re-entry lock', () => {
  it('allows only one active run per batch and rejects concurrent starts with 409', () => {
    const batch = makeBatch();
    const first = beginRun(ctx.db.orm, batch.id);
    expect(first.runMode).toBe('INITIAL');
    expect(first.status).toBe('RUNNING');

    try {
      beginRun(ctx.db.orm, batch.id);
      throw new Error('expected BATCH_ALREADY_RUNNING');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('BATCH_ALREADY_RUNNING');
      expect((error as AppError).status).toBe(409);
    }

    // Concurrent-ish double claim: exactly one active run row exists.
    const active = ctx.db.sqlite.prepare("SELECT COUNT(*) AS count FROM runs WHERE batch_id = ? AND status = 'RUNNING'").get(batch.id) as {
      count: number;
    };
    expect(active.count).toBe(1);
  });

  it('uses RECOVERY mode after a NEEDS_RECOVERY run and refuses to reopen a COMPLETED batch', () => {
    const batch = makeBatch();
    const first = beginRun(ctx.db.orm, batch.id);
    finishRun(ctx.db.orm, { runId: first.id, batchId: batch.id, status: 'NEEDS_RECOVERY', durationMs: 50 });
    expect(listRuns(ctx.db.orm, batch.id).map((run) => run.status)).toEqual(['NEEDS_RECOVERY']);

    const second = beginRun(ctx.db.orm, batch.id);
    expect(second.runMode).toBe('RECOVERY');
    finishRun(ctx.db.orm, { runId: second.id, batchId: batch.id, status: 'COMPLETED', durationMs: 40 });

    try {
      beginRun(ctx.db.orm, batch.id);
      throw new Error('expected BATCH_ALREADY_COMPLETED');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('BATCH_ALREADY_COMPLETED');
    }
    const runRows = ctx.db.orm.select().from(runs).all();
    expect(runRows).toHaveLength(2);
  });

  it('persists SUBMITTING before submit and keeps the receipt on SUCCESS', () => {
    const batch = makeBatch();
    markItemSubmitting(ctx.db.orm, batch.id, 'ORD-2026-0001');
    let item = ctx.db.orm.select().from(batchItems).all().find((row) => row.businessKey === 'ORD-2026-0001');
    expect(item?.status).toBe('SUBMITTING');
    expect(item?.attempts).toBe(1);

    completeItem(ctx.db.orm, {
      batchId: batch.id,
      businessKey: 'ORD-2026-0001',
      receiptId: 'RCP-0001',
      payloadPatch: { receiptId: 'RCP-0001', reconciled: false },
    });
    item = ctx.db.orm.select().from(batchItems).all().find((row) => row.businessKey === 'ORD-2026-0001');
    expect(item?.status).toBe('SUCCESS');
    expect(item?.remoteReceiptId).toBe('RCP-0001');
    expect(JSON.parse(item?.payloadJson ?? '{}')).toMatchObject({ receiptId: 'RCP-0001' });
  });
});
