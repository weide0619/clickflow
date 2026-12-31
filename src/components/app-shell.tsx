'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Layers, ShieldCheck, Terminal, Workflow, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

const NAV: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: '/', label: 'Control room', icon: Activity },
  { href: '/batches', label: 'Batches', icon: Layers },
];

function activePath(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Brand({ dark = false }: { dark?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-flow-500 text-ink-950 shadow-[0_10px_24px_-10px_rgba(6,182,212,0.9)]">
        <Workflow className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className={`block text-[17px] font-semibold leading-tight tracking-[-0.02em] ${dark ? 'text-white' : 'text-ink-950'}`}>
          ClickFlow
        </span>
        <span className={`block font-mono text-[9px] font-medium uppercase tracking-[0.18em] ${dark ? 'text-ink-400' : 'text-ink-500'}`}>
          Resilient automation
        </span>
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[252px_minmax(0,1fr)]">
      <aside className="app-sidebar sticky top-0 hidden h-screen flex-col overflow-y-auto px-5 py-6 lg:flex">
        <div className="px-2">
          <Brand dark />
        </div>

        <nav className="mt-9 flex-1" aria-label="Primary">
          <p className="mb-2 px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-500">
            Automation ops
          </p>
          <ul className="space-y-1">
            {NAV.map((item) => {
              const active = activePath(pathname, item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={`nav-link ${active ? 'nav-link-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-4">
            <p className="flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-flow-300">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              Reliability protocol
            </p>
            <ol className="mt-3 space-y-2 text-[11px] leading-5 text-ink-300">
              <li className="flex gap-2">
                <span className="font-mono text-flow-400">01</span> Persist SUBMITTING before any remote POST
              </li>
              <li className="flex gap-2">
                <span className="font-mono text-flow-400">02</span> Ambiguous drop → UNKNOWN, halt, keep evidence
              </li>
              <li className="flex gap-2">
                <span className="font-mono text-flow-400">03</span> Recovery reconciles by business key before retry
              </li>
            </ol>
          </div>
        </nav>

        <div className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Playwright · SQLite WAL
          </div>
          <p className="mt-2 text-[11px] leading-5 text-ink-400">
            Batch-scoped idempotency with live run logs and reconciliation reports.
          </p>
          <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-flow-400" aria-hidden="true" />
              UNKNOWN-safe
            </span>
            <span>v0.1</span>
          </div>
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-ink-200/80 bg-paper/95 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between px-4 pb-2 pt-3 sm:px-6">
            <Brand />
            <span className="badge badge-flow">SQLite WAL</span>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 sm:px-5" aria-label="Primary mobile">
            {NAV.map((item) => {
              const active = activePath(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                    active ? 'bg-ink-900 text-white' : 'text-ink-600 hover:bg-ink-100'
                  }`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </header>

        <main className="app-canvas flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
