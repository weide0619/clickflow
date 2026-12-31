'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Layers, Workflow, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

const NAV: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: '/', label: 'Control room', icon: Activity },
  { href: '/batches', label: 'Batches', icon: Layers },
];

function activePath(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-ink-950">
      <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)] text-white">
        <Workflow className="size-5" aria-hidden="true" />
      </span>
      ClickFlow
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';

  return (
    <div className="app-canvas min-h-screen">
      <header className="sticky top-0 z-30 border-b border-ink-200/70 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-8">
          <Brand />
          <nav aria-label="Primary" className="flex rounded-xl bg-ink-50 p-1">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = activePath(pathname, href);
              return (
                <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                  className={`nav-link gap-2 px-2 text-xs sm:px-4 sm:text-sm ${active ? 'nav-link-active' : ''}`}>
                  <Icon className="hidden size-4 sm:block" aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-9">{children}</main>
    </div>
  );
}
