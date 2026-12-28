'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RoleWorkspaceShell, type WorkspaceRole } from '@outcometrik/access';

export function RoleLayoutShell({
  role,
  trackHash = false,
  workspaceSwitcher,
  navItems,
  children,
}: {
  role: WorkspaceRole;
  trackHash?: boolean;
  workspaceSwitcher?: (compact: boolean) => ReactNode;
  navItems?: import('@outcometrik/ui').ShellNavItem[];
  children: ReactNode;
}) {
  const pathname = usePathname() || `/${role}`;
  const searchParams = useSearchParams();
  const router = useRouter();
  const [hash, setHash] = useState('');
  const search = searchParams.toString();
  const navigationPath = search ? `${pathname}?${search}` : pathname;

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
      currentPath={navigationPath}
      currentHash={hash}
      workspaceSwitcher={workspaceSwitcher}
      navItems={navItems}
      linkComponent={Link}
      onRedirect={handleRedirect}
    >
      {children}
    </RoleWorkspaceShell>
  );
}
