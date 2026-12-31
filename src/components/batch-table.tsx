import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { BatchRow } from '@/db/schema';
import { formatDateTime, scenarioTitle, shortId } from '@/lib/format';
import { BatchStatusBadge } from '@/components/status-badges';

export function BatchTable({ batches }: { batches: BatchRow[] }) {
  if (batches.length === 0) {
    return (
      <div className="card px-6 py-12 text-center">
        <p className="text-sm font-semibold text-ink-800">No batches yet</p>
        <p className="mx-auto mt-1.5 max-w-md text-xs leading-5 text-ink-500">
          Launch a scenario above. Every batch gets its own idempotency ledger, run history, evidence folder and
          reconciliation report.
        </p>
      </div>
    );
  }
  return (
    <div className="card overflow-hidden">
      <div className="table-shell">
        <table className="data-table min-w-[880px]" data-testid="batch-table">
          <thead>
            <tr>
              <th>Batch</th>
              <th>Scenario</th>
              <th>Status</th>
              <th>Items</th>
              <th>Created</th>
              <th>Finished</th>
              <th className="text-right">Open</th>
            </tr>
          </thead>
          <tbody>
            {batches.map((batch) => (
              <tr key={batch.id} data-testid={`batch-row-${batch.id}`}>
                <td>
                  <span className="font-mono text-[11px] font-semibold text-flow-700">{shortId(batch.id, 12)}</span>
                  <span className="mt-0.5 block max-w-[260px] truncate text-xs text-ink-400">{batch.inputSource}</span>
                </td>
                <td>
                  <span className="text-sm font-semibold text-ink-900">{scenarioTitle(batch.scenarioId)}</span>
                </td>
                <td>
                  <BatchStatusBadge status={batch.status} />
                </td>
                <td>
                  <span className="font-mono text-xs text-ink-600">{batch.totalItems}</span>
                </td>
                <td className="whitespace-nowrap text-xs text-ink-600">{formatDateTime(batch.createdAt)}</td>
                <td className="whitespace-nowrap text-xs text-ink-600">{formatDateTime(batch.completedAt)}</td>
                <td className="text-right">
                  <Link href={`/batches/${batch.id}`} className="btn btn-outline btn-sm">
                    Inspect
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
