import Link from 'next/link';
import { ArrowUpRight, Layers, ShieldCheck, TimerReset, Zap } from 'lucide-react';
import { BatchTable } from '@/components/batch-table';
import { Launcher } from '@/components/launcher';
import { getDb, portalBaseUrl } from '@/db/runtime';
import { listRecentBatches } from '@/engine/store';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const db = getDb();
  const batches = listRecentBatches(db.orm, 8);
  const portalUrl = portalBaseUrl();

  return (
    <div className="space-y-7">
      <section className="relative overflow-hidden rounded-3xl bg-ink-950 px-6 py-7 text-white shadow-lift sm:px-8 sm:py-8">
        <div
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full opacity-30 blur-3xl"
          style={{ background: 'radial-gradient(circle, #22d3ee 0%, transparent 70%)' }}
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="h-px w-7 bg-flow-400" />
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-flow-300">
              Automation control room
            </p>
          </div>
          <h1 className="mt-3 max-w-3xl text-3xl font-semibold tracking-[-0.035em] sm:text-[2.5rem] sm:leading-[1.08]">
            Automate the flow. Survive the drop.
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-ink-300 sm:text-[15px]">
            A legacy portal can commit a row and lose the response. ClickFlow persists{' '}
            <span className="font-mono text-flow-300">SUBMITTING</span> before every remote write, parks ambiguous
            failures as <span className="font-mono text-warn-100">UNKNOWN</span>, and recovers by reconciling against the
            remote system — never by blindly clicking submit again.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {[
              { icon: Layers, label: 'PRIMARY KEY (batch_id, business_key)' },
              { icon: ShieldCheck, label: 'UNKNOWN → remote lookup → zero duplicate writes' },
              { icon: TimerReset, label: 'Live run logs · immutable reconciliation report' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-200"
                >
                  <Icon className="h-3.5 w-3.5 text-flow-400" aria-hidden="true" />
                  {item.label}
                </span>
              );
            })}
          </div>
        </div>
      </section>

      <Launcher portalUrl={portalUrl} />

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-3">
              <span className="h-px w-7 bg-flow-500" />
              <p className="kicker">Run history</p>
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-ink-950">Recent batches</h2>
            <p className="mt-1 text-sm text-ink-500">
              Each batch owns its idempotency ledger; recovery runs attach to the same batch.
            </p>
          </div>
          <Link href="/batches" className="btn btn-outline btn-sm">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            All batches
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <BatchTable batches={batches} />
      </section>
    </div>
  );
}
