import Link from 'next/link';
import { Activity } from 'lucide-react';
import { BatchTable } from '@/components/batch-table';
import { PageHeader } from '@/components/page-header';
import { getDb } from '@/db/runtime';
import { listRecentBatches } from '@/engine/store';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Batches',
};

export default function BatchesPage() {
  const db = getDb();
  const batches = listRecentBatches(db.orm, 100);

  return (
    <>
      <PageHeader
        kicker="Run history"
        title="Batches"
        description="Every logical automation task is a batch. Initial and recovery runs share the same batch_items ledger, so a business key can never be submitted twice across runs."
        actions={
          <Link href="/" className="btn btn-flow">
            <Activity className="h-4 w-4" aria-hidden="true" />
            Open control room
          </Link>
        }
      />
      <BatchTable batches={batches} />
    </>
  );
}
