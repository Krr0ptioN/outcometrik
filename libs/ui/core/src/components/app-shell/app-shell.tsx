'use client';

import * as React from 'react';
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useControllableState } from '../../hooks/use-controllable-state';
import { useMediaQuery } from '../../hooks/use-media-query';
import { Slot } from '../../primitives/slot';
import { cn } from '../../utils/cn';
import { Avatar, AvatarFallback } from '../avatar';
import { BrandCrest } from '../brand-crest';
import { Button } from '../button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../dialog';
import { ThemeToggle } from '../theme-toggle';
import { AppShellContext, useAppShell } from './app-shell.context';
import type {
  AppShellProps,
  RoleSidebarShellProps,
  ShellLinkComponent,
  ShellNavItem,
  ShellUser,
  StudentTopNavShellProps,
} from './app-shell.types';
import { appShellNavItemVariants } from './app-shell.variants';

export function AppShell({
  layout = 'sidebar',
  collapsed: collapsedProp,
  defaultCollapsed = false,
  onCollapsedChange,
  mobileOpen: mobileOpenProp,
  defaultMobileOpen = false,
  onMobileOpenChange,
  className,
  children,
  ...props
}: AppShellProps) {
  const isTabletRail = useMediaQuery(
    '(min-width: 768px) and (max-width: 1023px)',
  );
  const [manualCollapsed, setManualCollapsed] = useControllableState<
    boolean | undefined
  >({
    prop: collapsedProp,
    defaultProp: defaultCollapsed ? true : undefined,
    onChange: (next) => {
      if (next !== undefined) onCollapsedChange?.(next);
    },
  });

  const [mobileOpen, setMobileOpen] = useControllableState<boolean>({
    prop: mobileOpenProp,
    defaultProp: defaultMobileOpen,
    onChange: onMobileOpenChange,
  });

  const collapsed = manualCollapsed ?? isTabletRail;

  const setCollapsed = React.useCallback(
    (next: boolean) => setManualCollapsed(next),
    [setManualCollapsed],
  );

  const toggleCollapsed = React.useCallback(
    () => setManualCollapsed((prev) => !(prev ?? isTabletRail)),
    [setManualCollapsed, isTabletRail],
  );

  const ctx = React.useMemo(
    () => ({
      collapsed,
      setCollapsed,
      toggleCollapsed,
      mobileOpen,
      setMobileOpen,
    }),
    [collapsed, setCollapsed, toggleCollapsed, mobileOpen, setMobileOpen],
  );

  return (
    <AppShellContext.Provider value={ctx}>
      <div
        data-slot={
          layout === 'topbar' ? 'student-topnav-shell' : 'role-sidebar-shell'
        }
        data-layout={layout}
        data-collapsed={collapsed ? 'true' : 'false'}
        className={cn(
          'flex min-h-svh w-full flex-col bg-background text-foreground',
          layout === 'sidebar' && 'md:flex-row',
          className,
        )}
        {...props}
      >
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        {children}
      </div>
    </AppShellContext.Provider>
  );
}

export function AppShellSidebar({
  className,
  children,
  ...props
}: React.ComponentProps<'aside'>) {
  const { collapsed } = useAppShell();

  return (
    <aside
      aria-label="Primary navigation"
      data-slot="role-sidebar"
      className={cn(
        'sticky top-0 hidden h-svh shrink-0 flex-col border-r border-sidebar-border bg-sidebar py-4 transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex',
        collapsed ? 'w-[58px]' : 'w-[240px]',
        className,
      )}
      {...props}
    >
      {children}
    </aside>
  );
}

export function AppShellNavItem({
  asChild = false,
  variant = 'sidebar',
  compact = false,
  active = false,
  className,
  ...props
}: React.ComponentProps<'a'> & {
  asChild?: boolean;
  variant?: 'sidebar' | 'topbar';
  compact?: boolean;
  active?: boolean;
}) {
  const Comp = asChild ? Slot : 'a';

  return (
    <Comp
      data-slot={
        variant === 'topbar' ? 'student-nav-tab' : 'role-sidebar-nav-item'
      }
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'page' : undefined}
      className={cn(
        appShellNavItemVariants({ variant, compact, active }),
        className,
      )}
      {...props}
    />
  );
}

export function AppShellContent({
  className,
  children,
  containerClassName,
  ...props
}: React.ComponentProps<'main'> & {
  containerClassName?: string;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={cn('min-w-0 flex-1 outline-none', className)}
      {...props}
    >
      <div
        data-slot="role-sidebar-content"
        className={cn(
          'mx-auto w-full max-w-7xl px-5 py-6 sm:px-8 lg:px-10 lg:py-8',
          containerClassName,
        )}
      >
        {children}
      </div>
    </main>
  );
}

export function AppShellMobileDrawer({
  title,
  side = 'left',
  className,
  children,
}: {
  title: string;
  side?: 'left' | 'right';
  className?: string;
  children: React.ReactNode;
}) {
  const { mobileOpen, setMobileOpen } = useAppShell();

  return (
    <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
      <DialogContent
        variant={side === 'left' ? 'drawer-left' : 'drawer-right'}
        closeLabel={`Close ${title.toLowerCase()}`}
        className={cn(
          'flex flex-col gap-0 p-0 py-4 md:hidden',
          side === 'left' ? 'bg-sidebar' : 'bg-card',
          className,
        )}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">
          Workspace navigation links and account actions.
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function renderNavLink(
  item: ShellNavItem,
  variant: 'sidebar' | 'topbar',
  isCompact: boolean,
  LinkComp?: ShellLinkComponent,
  onNavigate?: () => void,
) {
  const isActive = Boolean(item.active);
  const inner = (
    <>
      <span
        className={cn(
          'flex min-w-0 items-center',
          isCompact ? 'justify-center' : 'gap-2.5',
        )}
      >
        {item.icon ? (
          <span className="shrink-0 [&_svg]:size-4" aria-hidden="true">
            {item.icon}
          </span>
        ) : null}
        {isCompact ? (
          <span className="sr-only">{item.label}</span>
        ) : (
          <span className="truncate">{item.label}</span>
        )}
      </span>
      {!isCompact && variant === 'sidebar' && item.badge ? (
        <span className="tabular-mono shrink-0 rounded-[var(--radius-tag)] bg-background/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          {item.badge}
        </span>
      ) : null}
    </>
  );

  if (LinkComp) {
    return (
      <AppShellNavItem
        key={item.id}
        asChild
        variant={variant}
        compact={isCompact}
        active={isActive}
      >
        <LinkComp
          href={item.href}
          aria-current={isActive ? 'page' : undefined}
          title={isCompact ? item.label : undefined}
          onClick={onNavigate}
        >
          {inner}
        </LinkComp>
      </AppShellNavItem>
    );
  }

  return (
    <AppShellNavItem
      key={item.id}
      href={item.href}
      variant={variant}
      compact={isCompact}
      active={isActive}
      title={isCompact ? item.label : undefined}
      onClick={onNavigate}
    >
      {inner}
    </AppShellNavItem>
  );
}

function SidebarFooterBlock({
  isCompact,
  user,
  onSignOut,
  signingOut,
  signOutError,
}: {
  isCompact: boolean;
  user?: ShellUser;
  onSignOut?: () => void;
  signingOut: boolean;
  signOutError: string | null;
}) {
  return (
    <div
      data-slot="role-sidebar-footer"
      className={cn(
        'mt-auto flex flex-col gap-2.5 border-t border-sidebar-border pt-3',
        isCompact ? 'items-center px-1.5' : 'px-3',
      )}
    >
      {user ? (
        <div
          className={cn(
            'flex items-center gap-2.5',
            isCompact ? 'justify-center' : 'min-w-0',
          )}
        >
          <Avatar size="sm" className="shrink-0">
            <AvatarFallback className="bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent-primary)]">
              {user.initials}
            </AvatarFallback>
          </Avatar>
          {!isCompact ? (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-medium text-foreground">
                {user.name}
              </p>
              {user.subtitle ? (
                <p className="truncate text-[11.5px] text-muted-foreground">
                  {user.subtitle}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          'flex items-center gap-1.5',
          isCompact ? 'flex-col' : 'justify-between',
        )}
      >
        <ThemeToggle
          showLabel={!isCompact}
          variant="ghost"
          size={isCompact ? 'icon-sm' : 'sm'}
          className={cn(!isCompact && 'flex-1 justify-start')}
        />
        {onSignOut ? (
          <Button
            type="button"
            variant="ghost"
            size={isCompact ? 'icon-sm' : 'sm'}
            disabled={signingOut}
            onClick={onSignOut}
            aria-label={signingOut ? 'Signing out' : 'Sign out'}
            title={isCompact ? 'Sign out' : undefined}
            className={cn(
              'text-muted-foreground hover:text-foreground',
              !isCompact && 'shrink-0',
            )}
          >
            <LogOut className="size-4" aria-hidden="true" />
            {isCompact ? (
              <span className="sr-only">Sign out</span>
            ) : (
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            )}
          </Button>
        ) : null}
      </div>
      {signOutError && !isCompact ? (
        <p role="alert" className="text-xs text-destructive">
          {signOutError}
        </p>
      ) : null}
    </div>
  );
}

function RoleSidebarShellInner({
  workspaceLabel,
  brandSubtitle,
  navItems,
  user,
  onSignOut,
  signingOut = false,
  signOutError = null,
  linkComponent,
  children,
}: Omit<RoleSidebarShellProps, 'defaultCollapsed'>) {
  const { collapsed, toggleCollapsed, mobileOpen, setMobileOpen } =
    useAppShell();
  const closeMobile = React.useCallback(
    () => setMobileOpen(false),
    [setMobileOpen],
  );

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-sidebar px-4 md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Open navigation menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-4" aria-hidden="true" />
          </Button>
          <BrandCrest
            size="sm"
            subtitle={brandSubtitle}
            linkComponent={linkComponent}
          />
        </div>
        <ThemeToggle variant="ghost" size="icon-sm" />
      </header>

      <AppShellMobileDrawer title="Navigation menu" side="left">
        <div className="px-3 pb-4">
          <BrandCrest
            size="sm"
            subtitle={brandSubtitle}
            linkComponent={linkComponent}
          />
        </div>
        <div className="flex-1 overflow-y-auto px-2">
          <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">
            {workspaceLabel}
          </p>
          <nav
            aria-label={workspaceLabel}
            className="flex flex-col gap-1"
            data-slot="role-sidebar-nav"
          >
            {navItems.map((item) =>
              renderNavLink(item, 'sidebar', false, linkComponent, closeMobile),
            )}
          </nav>
        </div>
        <SidebarFooterBlock
          isCompact={false}
          user={user}
          onSignOut={onSignOut}
          signingOut={signingOut}
          signOutError={signOutError}
        />
      </AppShellMobileDrawer>

      <AppShellSidebar>
        <div
          className={cn(
            'flex items-center pb-4',
            collapsed ? 'flex-col gap-2 px-1.5' : 'justify-between gap-2 px-3',
          )}
        >
          <BrandCrest
            size="sm"
            subtitle={brandSubtitle}
            collapsed={collapsed}
            linkComponent={linkComponent}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleCollapsed}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden="true" />
            )}
          </Button>
        </div>

        <div
          className={cn(
            'flex-1 overflow-y-auto',
            collapsed ? 'px-1.5' : 'px-2.5',
          )}
        >
          {!collapsed ? (
            <p className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
              {workspaceLabel}
            </p>
          ) : null}
          <nav
            aria-label={workspaceLabel}
            className="flex flex-col gap-1"
            data-slot="role-sidebar-nav"
          >
            {navItems.map((item) =>
              renderNavLink(item, 'sidebar', collapsed, linkComponent),
            )}
          </nav>
        </div>

        <SidebarFooterBlock
          isCompact={collapsed}
          user={user}
          onSignOut={onSignOut}
          signingOut={signingOut}
          signOutError={signOutError}
        />
      </AppShellSidebar>

      <AppShellContent>{children}</AppShellContent>
    </>
  );
}

export function RoleSidebarShell({
  defaultCollapsed = false,
  ...props
}: RoleSidebarShellProps) {
  return (
    <AppShell layout="sidebar" defaultCollapsed={defaultCollapsed}>
      <RoleSidebarShellInner {...props} />
    </AppShell>
  );
}

function StudentTopNavShellInner({
  brandSubtitle = 'Student portal',
  navItems,
  user,
  onSignOut,
  signingOut = false,
  signOutError = null,
  linkComponent,
  children,
}: StudentTopNavShellProps) {
  const { mobileOpen, setMobileOpen } = useAppShell();
  const closeMobile = React.useCallback(
    () => setMobileOpen(false),
    [setMobileOpen],
  );

  return (
    <>
      <header
        data-slot="student-topbar"
        className="sticky top-0 z-30 h-14 border-b border-border bg-card/95 backdrop-blur-xs"
      >
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-6">
            <BrandCrest
              size="sm"
              subtitle={brandSubtitle}
              linkComponent={linkComponent}
            />

            <nav
              aria-label="Student navigation"
              className="hidden items-center gap-1 md:flex"
              data-slot="student-nav"
            >
              {navItems.map((item) =>
                renderNavLink(item, 'topbar', false, linkComponent),
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle variant="ghost" size="icon-sm" />

            {user ? (
              <div className="hidden items-center gap-2 border-l border-border pl-2.5 sm:flex">
                <Avatar size="sm">
                  <AvatarFallback className="bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent-primary)]">
                    {user.initials}
                  </AvatarFallback>
                </Avatar>
                <span className="max-w-[140px] truncate text-[13px] font-medium text-foreground">
                  {user.name}
                </span>
              </div>
            ) : null}

            {onSignOut ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={signingOut}
                onClick={onSignOut}
                className="hidden text-muted-foreground hover:text-foreground md:inline-flex"
              >
                <LogOut className="size-4" aria-hidden="true" />
                <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
              </Button>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Open student navigation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
              className="md:hidden"
            >
              <Menu className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>

      {signOutError ? (
        <div
          role="alert"
          className="border-b border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-2 text-center text-xs text-[var(--status-danger-fg)]"
        >
          {signOutError}
        </div>
      ) : null}

      <AppShellMobileDrawer title="Student navigation menu" side="right">
        <div className="px-4 pb-4">
          <BrandCrest
            size="sm"
            subtitle={brandSubtitle}
            linkComponent={linkComponent}
          />
        </div>
        <nav
          aria-label="Student mobile navigation"
          className="flex flex-1 flex-col gap-1 px-3"
        >
          {navItems.map((item) =>
            renderNavLink(item, 'sidebar', false, linkComponent, closeMobile),
          )}
        </nav>
        <div className="mt-auto border-t border-border px-4 pt-3">
          {user ? (
            <div className="mb-3 flex items-center gap-2.5">
              <Avatar size="sm">
                <AvatarFallback className="bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent-primary)]">
                  {user.initials}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-[13px] font-medium text-foreground">
                  {user.name}
                </p>
                {user.subtitle ? (
                  <p className="truncate text-[11.5px] text-muted-foreground">
                    {user.subtitle}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          {onSignOut ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={signingOut}
              onClick={onSignOut}
              className="w-full justify-start"
            >
              <LogOut className="size-4" aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </Button>
          ) : null}
        </div>
      </AppShellMobileDrawer>

      <AppShellContent containerClassName="max-w-6xl">
        {children}
      </AppShellContent>
    </>
  );
}

export function StudentTopNavShell(props: StudentTopNavShellProps) {
  return (
    <AppShell layout="topbar">
      <StudentTopNavShellInner {...props} />
    </AppShell>
  );
}
