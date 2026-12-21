'use client';

import type { ReactNode } from 'react';
import {
  InstitutionsStoreProvider,
  InstitutionWorkspaceSwitcher,
  StatsStoreProvider,
} from '@outcometrik/access';
import { RoleLayoutShell } from './role-layout-shell';

export function AdminLayoutShell({ children }: { children: ReactNode }) {
  return (
    <InstitutionsStoreProvider>
      <StatsStoreProvider>
        <RoleLayoutShell
          role="admin"
          workspaceSwitcher={(compact) => (
            <InstitutionWorkspaceSwitcher compact={compact} />
          )}
        >
          {children}
        </RoleLayoutShell>
      </StatsStoreProvider>
    </InstitutionsStoreProvider>
  );
}
