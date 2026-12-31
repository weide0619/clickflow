import { getDb } from '@/db/runtime';
import { errorResponse, jsonResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    const row = db.sqlite.prepare('SELECT 1 AS ok').get() as { ok: number };
    return jsonResponse({
      status: 'ok',
      service: 'clickflow',
      database: row.ok === 1,
      portalUrl: process.env.CLICKFLOW_PORTAL_URL ?? 'http://127.0.0.1:4010',
      time: Date.now(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
