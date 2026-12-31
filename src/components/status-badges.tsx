import type { BatchStatus, ItemStatus, RunMode, RunStatus } from '@/core/types';

type Tone = 'ok' | 'flow' | 'warn' | 'bad' | 'rec' | 'neutral';

function Badge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const BATCH: Record<BatchStatus, { label: string; tone: Tone }> = {
  RUNNING: { label: 'Running', tone: 'flow' },
  NEEDS_RECOVERY: { label: 'Needs recovery', tone: 'warn' },
  COMPLETED: { label: 'Completed', tone: 'ok' },
  FAILED: { label: 'Failed', tone: 'bad' },
};

export function BatchStatusBadge({ status }: { status: BatchStatus }) {
  const meta = BATCH[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

const ITEM: Record<ItemStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pending', tone: 'neutral' },
  SUBMITTING: { label: 'Submitting', tone: 'flow' },
  SUCCESS: { label: 'Success', tone: 'ok' },
  FAILED: { label: 'Failed', tone: 'bad' },
  UNKNOWN: { label: 'UNKNOWN', tone: 'warn' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
};

export function ItemStatusBadge({ status }: { status: ItemStatus }) {
  const meta = ITEM[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

const RUN_STATUS: Record<RunStatus, { label: string; tone: Tone }> = {
  RUNNING: { label: 'Running', tone: 'flow' },
  COMPLETED: { label: 'Completed', tone: 'ok' },
  NEEDS_RECOVERY: { label: 'Needs recovery', tone: 'warn' },
  FAILED: { label: 'Failed', tone: 'bad' },
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const meta = RUN_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function RunModeBadge({ mode }: { mode: RunMode }) {
  return <Badge tone={mode === 'RECOVERY' ? 'rec' : 'flow'}>{mode === 'RECOVERY' ? 'Recovery run' : 'Initial run'}</Badge>;
}

export function LogLevelBadge({ level }: { level: string }) {
  const tone: Tone =
    level === 'SUCCESS' ? 'ok' : level === 'ERROR' ? 'bad' : level === 'WARN' ? 'warn' : 'flow';
  return <Badge tone={tone}>{level}</Badge>;
}
