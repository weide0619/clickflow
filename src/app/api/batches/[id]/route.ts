import { getDb } from '@/db/runtime';
import { getBatchDetail } from '@/engine/store';
import { errorResponse, jsonResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const db = getDb();
    return jsonResponse(getBatchDetail(db.orm, id));
  } catch (error) {
    return errorResponse(error);
  }
}
