'use client';

import type { ReactNode } from 'react';

export type CoordinatorNavPath =
  | '/coordinator'
  | '/coordinator/analytics'
  | '/coordinator/approvals'
  | '/coordinator/po-sets'
  | '/coordinator/publications';

export interface CoordinatorShellProps {
  activePath?: CoordinatorNavPath;
  title: string;
  description: string;
  children: ReactNode;
}

export function CoordinatorShell({
  title,
  description,
  children,
}: CoordinatorShellProps) {
  return (
    <div className="flex w-full flex-col gap-6 p-6 lg:p-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}
