'use client';

'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { buildAdminRoleNav } from '@outcometrik/access/admin-navigation';
import {
  InstitutionsStoreProvider,
  InstitutionWorkspaceSwitcher,
  StatsStoreProvider,
} from '@outcometrik/access';
import { RoleLayoutShell } from './role-layout-shell';

export function AdminLayoutShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/admin';

  return (
    <InstitutionsStoreProvider>
      <StatsStoreProvider>
        <RoleLayoutShell
          role="admin"
          navItems={buildAdminRoleNav(pathname)}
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
