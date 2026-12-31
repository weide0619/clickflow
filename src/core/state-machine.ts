import type { ActionTaken, BatchStatus, ItemStatus, RunMode } from './types';

/**
 * Item state machine:
 *
 *   PENDING ──► SUBMITTING ──► SUCCESS
 *      │            ├────────► FAILED (confirmed not written)
 *      │            └────────► UNKNOWN (ambiguous network/timeout/crash)
 *      ├────────► SKIPPED
 *      │
 *   FAILED ────► SUBMITTING (recovery retries a confirmed-unwritten row)
 *   UNKNOWN ───► SUCCESS    (reconciler finds the remote record -> RECONCILED_EXISTING)
 *           └──► SUBMITTING (reconciler proves remote absent -> safe resubmit)
 */
const ITEM_TRANSITIONS: Record<ItemStatus, ItemStatus[]> = {
  PENDING: ['SUBMITTING', 'SKIPPED'],
  SUBMITTING: ['SUCCESS', 'FAILED', 'UNKNOWN'],
  UNKNOWN: ['SUCCESS', 'SUBMITTING'],
  FAILED: ['SUBMITTING', 'SKIPPED'],
  SUCCESS: [],
  SKIPPED: [],
};

export function canTransitionItem(from: ItemStatus, to: ItemStatus): boolean {
  return ITEM_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertItemTransition(from: ItemStatus, to: ItemStatus): void {
  if (!canTransitionItem(from, to)) {
    throw new Error(`Illegal item transition: ${from} -> ${to}`);
  }
}

export type SubmitFailureKind = 'AMBIGUOUS' | 'CONFIRMED_NOT_WRITTEN';

/**
 * Network drops, timeouts and page crashes are ambiguous: the remote side may
 * already have committed. A clean 5xx before write is confirmed-not-written.
 */
export function classifySubmitFailure(kind: 'NETWORK_DROP' | 'TIMEOUT' | 'PAGE_CRASH' | 'REMOTE_5XX'): SubmitFailureKind {
  return kind === 'REMOTE_5XX' ? 'CONFIRMED_NOT_WRITTEN' : 'AMBIGUOUS';
}

export function statusAfterSubmitFailure(kind: SubmitFailureKind): Extract<ItemStatus, 'UNKNOWN' | 'FAILED'> {
  return kind === 'AMBIGUOUS' ? 'UNKNOWN' : 'FAILED';
}

export interface UnknownResolution {
  action: Extract<ActionTaken, 'RECONCILED_EXISTING' | 'SUBMITTED'>;
  nextStatus: Extract<ItemStatus, 'SUCCESS' | 'SUBMITTING'>;
  resubmit: boolean;
}

/**
 * UNKNOWN must never be retried blindly. The reconciler queries the remote
 * system first: existing record -> backfill receipt; absent -> safe resubmit.
 */
export function resolveUnknownOutcome(remoteRecordExists: boolean): UnknownResolution {
  if (remoteRecordExists) {
    return { action: 'RECONCILED_EXISTING', nextStatus: 'SUCCESS', resubmit: false };
  }
  return { action: 'SUBMITTED', nextStatus: 'SUBMITTING', resubmit: true };
}

export function shouldProcessInRecovery(status: ItemStatus): boolean {
  return status === 'UNKNOWN' || status === 'FAILED' || status === 'SUBMITTING' || status === 'PENDING';
}

export function batchStatusAfterRun(input: {
  abortedForUnknown: boolean;
  failedCount: number;
  pendingCount: number;
}): BatchStatus {
  if (input.abortedForUnknown || input.failedCount > 0 || input.pendingCount > 0) {
    return 'NEEDS_RECOVERY';
  }
  return 'COMPLETED';
}

export function nextRunMode(previousRuns: number): RunMode {
  return previousRuns === 0 ? 'INITIAL' : 'RECOVERY';
}

export function itemStats(items: Array<{ status: ItemStatus }>): Record<ItemStatus, number> {
  const stats: Record<ItemStatus, number> = {
    PENDING: 0,
    SUBMITTING: 0,
    SUCCESS: 0,
    FAILED: 0,
    UNKNOWN: 0,
    SKIPPED: 0,
  };
  for (const item of items) {
    stats[item.status] += 1;
  }
  return stats;
}
