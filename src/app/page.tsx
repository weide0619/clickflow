import Link from 'next/link';
import { ArrowUpRight, Zap } from 'lucide-react';
import { BatchTable } from '@/components/batch-table';
import { Launcher } from '@/components/launcher';
import { getDb, portalBaseUrl } from '@/db/runtime';
import { listRecentBatches } from '@/engine/store';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const db = getDb();
  const batches = listRecentBatches(db.orm, 8);
  const portalUrl = portalBaseUrl();

  return (
    <div className="space-y-7">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-ink-950 sm:text-4xl">Control room</h1>
        <p className="mt-2 text-sm text-ink-500">Start a batch here or resume an interrupted run from recent batches.</p>
      </header>

      <Launcher portalUrl={portalUrl} />

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-ink-950">Recent batches</h2>
            <p className="mt-1 text-sm text-ink-500">
              Open a batch to review its logs, receipts and recovery history.
            </p>
          </div>
          <Link href="/batches" className="btn btn-outline btn-sm">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            All batches
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <BatchTable batches={batches} />
      </section>
    </div>
  );
}
