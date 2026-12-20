'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  InstitutionsStoreProvider,
  InstitutionWorkspaceSwitcher,
  RoleWorkspaceShell,
  StatsStoreProvider,
  type WorkspaceRole,
} from '@outcometrik/access';

export function RoleLayoutShell({
  role,
  trackHash = false,
  workspaceSwitcher,
  children,
}: {
  role: WorkspaceRole;
  trackHash?: boolean;
  workspaceSwitcher?: (compact: boolean) => ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname() || `/${role}`;
  const router = useRouter();
  const [hash, setHash] = useState('');

  useEffect(() => {
    if (!trackHash) return;
    const syncHash = () => setHash(window.location.hash);
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [trackHash]);

  const handleRedirect = useCallback(
    (target: string) => {
      router.replace(target);
    },
    [router],
  );

  return (
    <RoleWorkspaceShell
      role={role}
      brandSubtitle="Acıbadem CSE"
      currentPath={pathname}
      currentHash={hash}
      workspaceSwitcher={workspaceSwitcher}
      linkComponent={Link}
      onRedirect={handleRedirect}
    >
      {children}
    </RoleWorkspaceShell>
  );
}

export function AdminLayoutShell({ children }: { children: ReactNode }) {
  return (
    <InstitutionsStoreProvider>
      <StatsStoreProvider>
        <AdminWorkspaceLayout>{children}</AdminWorkspaceLayout>
      </StatsStoreProvider>
    </InstitutionsStoreProvider>
  );
}

function AdminWorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <RoleLayoutShell
      role="admin"
      workspaceSwitcher={(compact) => (
        <InstitutionWorkspaceSwitcher compact={compact} />
      )}
    >
      {children}
    </RoleLayoutShell>
  );
}
