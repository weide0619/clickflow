import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { artifactsRoot, getDb } from '@/db/runtime';
import { requireBatch } from '@/engine/store';
import { errorResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.html': 'text/plain; charset=utf-8', // DOM snapshots are evidence, never executed
  '.txt': 'text/plain; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export async function GET(_request: Request, context: { params: Promise<{ id: string; path: string[] }> }) {
  try {
    const { id, path: segments } = await context.params;
    const db = getDb();
    requireBatch(db.orm, id);

    const relative = (segments ?? []).join('/');
    if (!relative || relative.includes('\0') || relative.includes('\\') || relative.split('/').some((part) => part === '..' || part === '.' || part === '')) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    const base = path.resolve(/*turbopackIgnore: true*/ artifactsRoot(), id);
    const target = path.resolve(/*turbopackIgnore: true*/ base, relative);
    if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!fs.existsSync(/*turbopackIgnore: true*/ target) || !fs.statSync(/*turbopackIgnore: true*/ target).isFile()) {
      return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    const data = fs.readFileSync(/*turbopackIgnore: true*/ target);
    const ext = path.extname(target).toLowerCase();
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
