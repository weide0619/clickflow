import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { AppError } from '@/core/errors';
import { artifactsRoot, getDb } from '@/db/runtime';
import { requireBatch } from '@/engine/store';
import { errorResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const batch = requireBatch(db.orm, id);
    if (batch.scenarioId !== 'excel-to-form') {
      throw new AppError('NOT_FOUND', 404, 'This batch has no form result workbook');
    }
    const target = path.join(/*turbopackIgnore: true*/ artifactsRoot(), id, 'form_batch_result.xlsx');
    if (!fs.existsSync(/*turbopackIgnore: true*/ target)) {
      throw new AppError('NOT_FOUND', 404, 'Result workbook has not been generated yet');
    }
    const data = fs.readFileSync(/*turbopackIgnore: true*/ target);
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="form_batch_result.xlsx"',
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
