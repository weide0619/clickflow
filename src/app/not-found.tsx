import Link from 'next/link';
import { ArrowLeft, Workflow } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="card w-full max-w-lg p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-950 text-flow-400">
          <Workflow className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="kicker mt-5">404 · Not found</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-ink-950">That batch does not exist</h1>
        <p className="mt-2 text-sm leading-6 text-ink-500">
          The batch id may be mistyped, or the database was reset. Start a new scenario from the control room.
        </p>
        <Link href="/" className="btn btn-primary mt-6">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to control room
        </Link>
      </div>
    </div>
  );
}
