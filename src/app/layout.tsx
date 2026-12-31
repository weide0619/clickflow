import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { AppShell } from '@/components/app-shell';

export const metadata: Metadata = {
  title: {
    default: 'ClickFlow — Resilient Business Process Automation',
    template: '%s · ClickFlow',
  },
  description:
    'Batch-idempotent automation with UNKNOWN reconciliation: Playwright drives mock ERP workflows and never blindly retries an ambiguous write.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#08131f',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
