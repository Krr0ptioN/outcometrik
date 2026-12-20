'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  AwardIcon,
  BarChart3Icon,
  BookMarkedIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  GraduationCapIcon,
  LandmarkIcon,
  ListChecksIcon,
  SchoolIcon,
  FileTextIcon,
  LayersIcon,
  LayoutDashboardIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
  UsersIcon,
} from 'lucide-react';

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  RoleSidebarShell,
  Skeleton,
  StudentTopNavShell,
  type ShellLinkComponent,
  type ShellNavItem,
} from '@outcometrik/ui';

import { errorMessage, signOut } from './api';
import { useSession } from './components';

import {
  formatShellUser,
  getUnauthorizedRedirect,
  type WorkspaceRole,
} from './role-access';

export interface RoleWorkspaceShellProps {
  role: WorkspaceRole;
  workspaceLabel?: string;
  brandSubtitle?: string;
  workspaceSwitcher?: (compact: boolean) => React.ReactNode;
  navItems?: ShellNavItem[];
  currentPath?: string;
  currentHash?: string;
  linkComponent?: ShellLinkComponent;
  onRedirect?: (target: string) => void;
  children: React.ReactNode;
}

const DEFAULT_WORKSPACE_LABELS: Record<WorkspaceRole, string> = {
  admin: 'Administrator workspace',
  coordinator: 'Coordinator workspace',
  instructor: 'Instructor workspace',
  student: 'Student portal',
};

export function buildDefaultRoleNav(
  role: WorkspaceRole,
  currentPath = '',
  _currentHash = '',
): ShellNavItem[] {
  void _currentHash;

  if (role === 'admin') {
    return [
      {
        id: 'overview',
        section: 'Workspace',
        label: 'Overview',
        href: '/admin',
        icon: <LayoutDashboardIcon />,
        active: currentPath === '/admin' || currentPath === '',
      },
      {
        id: 'academic',
        section: 'Academic',
        label: 'Catalog',
        href: '/admin/academic',
        icon: <BookOpenIcon />,
        active: currentPath === '/admin/academic',
        children: [
          {
            id: 'academic-departments',
            label: 'Departments',
            href: '/admin/academic/departments',
            icon: <LandmarkIcon />,
            active: currentPath === '/admin/academic/departments',
          },
          {
            id: 'academic-programs',
            label: 'Programs',
            href: '/admin/academic/programs',
            icon: <GraduationCapIcon />,
            active: currentPath === '/admin/academic/programs',
            children: [
              {
                id: 'academic-program-courses',
                label: 'Program courses',
                href: '/admin/academic/program-courses',
                icon: <BookMarkedIcon />,
                active: currentPath === '/admin/academic/program-courses',
              },
              {
                id: 'academic-memberships',
                label: 'Program memberships',
                href: '/admin/academic/program-memberships',
                icon: <UsersIcon />,
                active: currentPath === '/admin/academic/program-memberships',
              },
            ],
          },
          {
            id: 'academic-terms',
            label: 'Academic terms',
            href: '/admin/academic/terms',
            icon: <CalendarDaysIcon />,
            active: currentPath === '/admin/academic/terms',
          },
          {
            id: 'academic-courses',
            label: 'Courses',
            href: '/admin/academic/courses',
            icon: <BookOpenIcon />,
            active: currentPath === '/admin/academic/courses',
            children: [
              {
                id: 'academic-offerings',
                label: 'Course offerings',
                href: '/admin/academic/offerings',
                icon: <SchoolIcon />,
                active: currentPath === '/admin/academic/offerings',
              },
              {
                id: 'academic-enrollments',
                label: 'Enrollments',
                href: '/admin/academic/enrollments',
                icon: <ListChecksIcon />,
                active: currentPath === '/admin/academic/enrollments',
              },
            ],
          },
        ],
      },
      {
        id: 'access',
        section: 'People & access',
        label: 'People & access',
        href: '/admin/users',
        icon: <UsersIcon />,
        active: currentPath.startsWith('/admin/users'),
        children: [
          {
            id: 'admin-students',
            label: 'Students',
            href: '/admin/users/students',
            icon: <GraduationCapIcon />,
            active: currentPath === '/admin/users/students',
          },
          {
            id: 'admin-instructors',
            label: 'Instructors',
            href: '/admin/users/instructors',
            icon: <AwardIcon />,
            active: currentPath === '/admin/users/instructors',
            children: [
              {
                id: 'admin-instructor-assignments',
                label: 'Teaching assignments',
                href: '/admin/academic/instructor-assignments',
                icon: <BookMarkedIcon />,
                active:
                  currentPath === '/admin/academic/instructor-assignments',
              },
            ],
          },
          {
            id: 'admin-coordinators',
            label: 'Coordinators',
            href: '/admin/users/coordinators',
            icon: <ClipboardCheckIcon />,
            active: currentPath === '/admin/users/coordinators',
          },
          {
            id: 'admin-access-management',
            label: 'Access management',
            href: '/admin/access',
            icon: <KeyRoundIcon />,
            active: currentPath === '/admin/access',
          },
        ],
      },
      {
        id: 'offerings',
        section: 'Program operations',
        label: 'Program structure',
        href: '/admin/offerings',
        icon: <LayersIcon />,
        active: currentPath.startsWith('/admin/offerings'),
      },
      {
        id: 'audit',
        section: 'Security',
        label: 'Audit log',
        href: '/admin/audit',
        icon: <ShieldCheckIcon />,
        active: currentPath.startsWith('/admin/audit'),
      },
    ];
  }

  if (role === 'coordinator') {
    return [
      {
        id: 'overview',
        section: 'Program',
        label: 'Overview',
        href: '/coordinator',
        icon: <LayoutDashboardIcon />,
        active: currentPath === '/coordinator' || currentPath === '',
      },
      {
        id: 'analytics',
        section: 'Analytics',
        label: 'Cohort analytics & trends',
        href: '/coordinator/analytics',
        icon: <BarChart3Icon />,
        active: currentPath.startsWith('/coordinator/analytics'),
      },
      {
        id: 'approvals',
        section: 'Curriculum',
        label: 'Syllabus approvals & weights',
        href: '/coordinator/approvals',
        icon: <ClipboardCheckIcon />,
        active: currentPath.startsWith('/coordinator/approvals'),
      },
      {
        id: 'po-sets',
        section: 'Curriculum',
        label: 'PO1–PO11 set manager',
        href: '/coordinator/po-sets',
        icon: <LayersIcon />,
        active: currentPath.startsWith('/coordinator/po-sets'),
      },
      {
        id: 'publications',
        section: 'Curriculum',
        label: 'Calculations & publications',
        href: '/coordinator/publications',
        icon: <FileTextIcon />,
        active: currentPath.startsWith('/coordinator/publications'),
      },
    ];
  }

  if (role === 'instructor') {
    return [
      {
        id: 'courses',
        section: 'Teaching',
        label: 'My courses & mapping',
        href: '/instructor',
        icon: <BookOpenIcon />,
        active: currentPath === '/instructor' || currentPath === '',
      },
      {
        id: 'gradebook',
        section: 'Teaching',
        label: 'Gradebook',
        href: '/instructor/gradebook',
        icon: <ClipboardCheckIcon />,
        active: currentPath.startsWith('/instructor/gradebook'),
      },
    ];
  }

  return [
    {
      id: 'profile',
      label: 'PO profile',
      href: '/student',
      icon: <AwardIcon />,
      active: currentPath === '/student' || currentPath === '',
    },
    {
      id: 'courses',
      label: 'My courses',
      href: '/student/courses',
      icon: <BookOpenIcon />,
      active: currentPath.startsWith('/student/courses'),
    },
    {
      id: 'reports',
      label: 'Snapshots & reports',
      href: '/student/reports',
      icon: <FileTextIcon />,
      active: currentPath.startsWith('/student/reports'),
    },
  ];
}

export function RoleWorkspaceShell({
  role,
  workspaceLabel,
  brandSubtitle = 'Acıbadem CSE',
  workspaceSwitcher,
  navItems,
  currentPath,
  currentHash = '',
  linkComponent,
  onRedirect,
  children,
}: RoleWorkspaceShellProps) {
  const session = useSession();
  const client = useQueryClient();

  const logout = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      await client.cancelQueries();
      client.clear();

      if (onRedirect) {
        onRedirect('/login');
      } else {
        window.location.assign('/login');
      }
    },
  });

  const redirectTarget = session.isSuccess
    ? getUnauthorizedRedirect(session.data, role, currentPath)
    : null;

  React.useEffect(() => {
    if (!redirectTarget) return;

    if (onRedirect) {
      onRedirect(redirectTarget);
    } else if (typeof window !== 'undefined') {
      window.location.replace(redirectTarget);
    }
  }, [redirectTarget, onRedirect]);

  const resolvedNavItems =
    navItems ?? buildDefaultRoleNav(role, currentPath, currentHash);

  const user = session.data?.user
    ? formatShellUser(session.data.user, role)
    : undefined;

  const signOutError = logout.isError ? errorMessage(logout.error) : null;

  const content = session.isPending ? (
    <div
      className="mx-auto flex max-w-5xl flex-col gap-5 p-6 sm:p-8"
      role="status"
      aria-label="Loading workspace"
    >
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  ) : session.isError ? (
    <div className="mx-auto max-w-2xl p-6 sm:p-8">
      <Alert variant="destructive">
        <AlertTitle>Unable to verify session</AlertTitle>
        <AlertDescription>{errorMessage(session.error)}</AlertDescription>
        <AlertAction>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void session.refetch()}
          >
            Try again
          </Button>
        </AlertAction>
      </Alert>
    </div>
  ) : redirectTarget ? (
    <div
      className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-2 p-6 text-center"
      role="status"
    >
      <p className="text-sm font-medium text-foreground">
        Redirecting to your authorized workspace…
      </p>
      <a
        href={redirectTarget}
        className="text-sm text-[var(--accent-primary)] underline-offset-4 hover:underline"
      >
        Continue manually
      </a>
    </div>
  ) : (
    children
  );

  if (role === 'student') {
    return (
      <StudentTopNavShell
        navItems={resolvedNavItems}
        user={user}
        onSignOut={() => logout.mutate()}
        signingOut={logout.isPending}
        signOutError={signOutError}
        linkComponent={linkComponent}
      >
        {content}
      </StudentTopNavShell>
    );
  }

  return (
    <RoleSidebarShell
      workspaceLabel={workspaceLabel ?? DEFAULT_WORKSPACE_LABELS[role]}
      brandSubtitle={brandSubtitle}
      sectionMode={role === 'admin' ? 'accordion' : 'always-visible'}
      workspaceSwitcher={workspaceSwitcher}
      navItems={resolvedNavItems}
      user={user}
      onSignOut={() => logout.mutate()}
      signingOut={logout.isPending}
      signOutError={signOutError}
      linkComponent={linkComponent}
    >
      {content}
    </RoleSidebarShell>
  );
}
