import type { ReactNode } from 'react';

interface PageHeaderProps {
  kicker: string;
  title: string;
  description: string;
  actions?: ReactNode;
}

export function PageHeader({ kicker, title, description, actions }: PageHeaderProps) {
  return (
    <div className="mb-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-3xl">
        <div className="flex items-center gap-3">
          <span className="h-px w-7 bg-flow-500" />
          <p className="kicker">{kicker}</p>
        </div>
        <h1 className="mt-2.5 text-3xl font-semibold tracking-[-0.035em] text-ink-950 sm:text-[2.35rem] sm:leading-[1.1]">
          {title}
        </h1>
        <p className="mt-2.5 text-sm leading-6 text-ink-500 sm:text-[15px]">{description}</p>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div> : null}
    </div>
  );
}
