'use client';

import { useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[ui] unexpected error', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="card w-full max-w-lg p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-bad-50 text-bad-700">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="kicker mt-5 text-bad-700">Unexpected error</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-ink-950">This view failed to render</h1>
        <p className="mt-2 text-sm leading-6 text-ink-500">
          Batch state lives in SQLite and is safe. Reload the view; if a run was active, open the batch to continue
          observing or trigger reconciliation recovery.
        </p>
        <button type="button" className="btn btn-primary mt-6" onClick={reset}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      </div>
    </div>
  );
}
