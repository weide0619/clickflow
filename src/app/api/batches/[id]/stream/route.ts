import { getDb } from '@/db/runtime';
import { getBatchDetail } from '@/engine/store';
import { errorResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-Sent Events snapshot stream. Emits the full batch detail every 300ms
 * while a run is active, sends one final snapshot when it reaches a terminal
 * state, then closes the stream.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = getDb();
  try {
    getBatchDetail(db.orm, id);
  } catch (error) {
    return errorResponse(error);
  }

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        timer = null;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const push = () => {
        if (closed) return;
        try {
          const detail = getBatchDetail(db.orm, id);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(detail)}\n\n`));
          if (detail.batch.status !== 'RUNNING') close();
        } catch (error) {
          try {
            controller.enqueue(
              encoder.encode(`event: error\ndata: ${JSON.stringify({ message: error instanceof Error ? error.message : 'stream error' })}\n\n`),
            );
          } catch {
            // ignore enqueue failure
          }
          close();
        }
      };

      push();
      if (!closed) {
        timer = setInterval(push, 300);
        timer.unref?.();
      }
      request.signal.addEventListener('abort', close);
    },
    cancel() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
