import { describe, expect, it } from 'vitest';
import { DEFAULT_FAULTS, normalizeFaults } from '@/core/faults';
import {
  batchStatusAfterRun,
  canTransitionItem,
  classifySubmitFailure,
  itemStats,
  nextRunMode,
  resolveUnknownOutcome,
  shouldProcessInRecovery,
  statusAfterSubmitFailure,
} from '@/core/state-machine';

describe('item state machine', () => {
  it('allows the legal transitions and blocks illegal ones', () => {
    expect(canTransitionItem('PENDING', 'SUBMITTING')).toBe(true);
    expect(canTransitionItem('SUBMITTING', 'SUCCESS')).toBe(true);
    expect(canTransitionItem('SUBMITTING', 'FAILED')).toBe(true);
    expect(canTransitionItem('SUBMITTING', 'UNKNOWN')).toBe(true);
    expect(canTransitionItem('UNKNOWN', 'SUCCESS')).toBe(true);
    expect(canTransitionItem('UNKNOWN', 'SUBMITTING')).toBe(true);
    expect(canTransitionItem('FAILED', 'SUBMITTING')).toBe(true);

    expect(canTransitionItem('PENDING', 'SUCCESS')).toBe(false);
    expect(canTransitionItem('SUCCESS', 'SUBMITTING')).toBe(false);
    expect(canTransitionItem('SUCCESS', 'UNKNOWN')).toBe(false);
    expect(canTransitionItem('UNKNOWN', 'FAILED')).toBe(false);
    expect(canTransitionItem('SKIPPED', 'SUBMITTING')).toBe(false);
  });

  it('classifies network drops, timeouts and crashes as ambiguous UNKNOWN, and a clean 5xx as FAILED', () => {
    expect(classifySubmitFailure('NETWORK_DROP')).toBe('AMBIGUOUS');
    expect(classifySubmitFailure('TIMEOUT')).toBe('AMBIGUOUS');
    expect(classifySubmitFailure('PAGE_CRASH')).toBe('AMBIGUOUS');
    expect(classifySubmitFailure('REMOTE_5XX')).toBe('CONFIRMED_NOT_WRITTEN');

    expect(statusAfterSubmitFailure('AMBIGUOUS')).toBe('UNKNOWN');
    expect(statusAfterSubmitFailure('CONFIRMED_NOT_WRITTEN')).toBe('FAILED');
  });

  it('reconciles UNKNOWN before ever considering a resubmit', () => {
    expect(resolveUnknownOutcome(true)).toEqual({
      action: 'RECONCILED_EXISTING',
      nextStatus: 'SUCCESS',
      resubmit: false,
    });
    expect(resolveUnknownOutcome(false)).toEqual({
      action: 'SUBMITTED',
      nextStatus: 'SUBMITTING',
      resubmit: true,
    });
  });

  it('decides recovery eligibility and batch status', () => {
    expect(shouldProcessInRecovery('UNKNOWN')).toBe(true);
    expect(shouldProcessInRecovery('FAILED')).toBe(true);
    expect(shouldProcessInRecovery('PENDING')).toBe(true);
    expect(shouldProcessInRecovery('SUBMITTING')).toBe(true);
    expect(shouldProcessInRecovery('SUCCESS')).toBe(false);
    expect(shouldProcessInRecovery('SKIPPED')).toBe(false);

    expect(batchStatusAfterRun({ abortedForUnknown: false, failedCount: 0, pendingCount: 0 })).toBe('COMPLETED');
    expect(batchStatusAfterRun({ abortedForUnknown: true, failedCount: 0, pendingCount: 12 })).toBe('NEEDS_RECOVERY');
    expect(batchStatusAfterRun({ abortedForUnknown: false, failedCount: 1, pendingCount: 0 })).toBe('NEEDS_RECOVERY');
    expect(batchStatusAfterRun({ abortedForUnknown: false, failedCount: 0, pendingCount: 1 })).toBe('NEEDS_RECOVERY');
    expect(nextRunMode(0)).toBe('INITIAL');
    expect(nextRunMode(1)).toBe('RECOVERY');
  });

  it('counts item statuses for dashboards', () => {
    expect(
      itemStats([
        { status: 'SUCCESS' },
        { status: 'SUCCESS' },
        { status: 'UNKNOWN' },
        { status: 'PENDING' },
        { status: 'FAILED' },
      ]),
    ).toEqual({ PENDING: 1, SUBMITTING: 0, SUCCESS: 2, FAILED: 1, UNKNOWN: 1, SKIPPED: 0 });
  });
});

describe('fault configuration normalization', () => {
  it('defaults to no faults and merges partial updates', () => {
    expect(normalizeFaults({})).toEqual(DEFAULT_FAULTS);
    expect(normalizeFaults({ dropResponseAfterWriteAtKey: 'ORD-2026-0018', domVariant: true })).toEqual({
      dropResponseAfterWriteAtKey: 'ORD-2026-0018',
      failBeforeWriteAtKey: null,
      domVariant: true,
      invoiceFailPage: null,
    });
    expect(normalizeFaults({ invoiceFailPage: '2' }).invoiceFailPage).toBe(2);
  });

  it('rejects invalid fault values', () => {
    expect(() => normalizeFaults({ domVariant: 'yes' })).toThrow(/domVariant/);
    expect(() => normalizeFaults({ invoiceFailPage: 0 })).toThrow(/invoiceFailPage/);
    expect(() => normalizeFaults({ dropResponseAfterWriteAtKey: 123 })).toThrow(/dropResponseAfterWriteAtKey/);
  });
});
