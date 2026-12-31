import { notFound } from 'next/navigation';
import { BatchDetailView } from '@/components/batch-detail-view';
import { AppError } from '@/core/errors';
import { getDb, portalBaseUrl } from '@/db/runtime';
import { getBatchDetail } from '@/engine/store';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  return { title: `Batch ${batchId.slice(0, 8)}` };
}

export default async function BatchDetailPage({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params;
  const db = getDb();
  try {
    const detail = getBatchDetail(db.orm, batchId);
    return <BatchDetailView initialDetail={detail} portalUrl={portalBaseUrl()} />;
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
}
