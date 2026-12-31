import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { AppError, serializeError } from '@/core/errors';

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', 422, 'Request body must be valid JSON');
  }
}

export function parseBody<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
    const first = issues[0];
    throw new AppError('VALIDATION_ERROR', 422, `${first?.path ? `${first.path}: ` : ''}${first?.message ?? 'Invalid request body'}`, {
      issues,
    });
  }
  return parsed.data as z.infer<T>;
}

export function errorResponse(error: unknown): NextResponse {
  const { status, body } = serializeError(error);
  if (status >= 500) console.error('[api] unexpected error:', error);
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function jsonResponse(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}
