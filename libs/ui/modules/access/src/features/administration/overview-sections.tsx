import {
  ArrowUpRightIcon,
  BookOpenIcon,
  KeyRoundIcon,
  Layers3Icon,
  UsersIcon,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@outcometrik/ui';
import type { Dashboard } from './api';

type AreaLink = readonly [label: string, href: string];

function AreaCard({
  title,
  description,
  icon: Icon,
  metric,
  links,
}: {
  title: string;
  description: string;
  icon: typeof UsersIcon;
  metric?: { label: string; value: number; href: string };
  links: readonly AreaLink[];
}) {
  return (
    <Card className="py-0">
      <CardHeader className="flex-row items-start justify-between gap-3 px-3 pb-2 pt-3">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
            {title}
          </CardTitle>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {description}
          </p>
        </div>
        {metric && (
          <a
            href={metric.href}
            className="shrink-0 text-right focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="block font-mono text-lg font-semibold tabular-nums">
              {metric.value.toLocaleString()}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              {metric.label}
            </span>
          </a>
        )}
      </CardHeader>
      <CardContent className="px-3 pb-2">
        <ul className="divide-y divide-border/70">
          {links.map(([label, href]) => (
            <li key={href}>
              <a
                href={href}
                className="flex min-h-8 items-center justify-between gap-2 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>{label}</span>
                <ArrowUpRightIcon
                  className="size-3.5 shrink-0 opacity-60"
                  aria-hidden="true"
                />
              </a>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function AdminOverviewSections({ data }: { data: Dashboard }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <AreaCard
        title="People & access"
        description="Manage student, instructor, and coordinator accounts."
        icon={UsersIcon}
        metric={{
          label: 'accounts',
          value: data.counts.users,
          href: '/admin/users',
        }}
        links={[
          ['All people', '/admin/users'],
          ['Students', '/admin/users/students'],
          ['Instructors and teaching assignments', '/admin/users/instructors'],
          ['Coordinators', '/admin/users/coordinators'],
        ]}
      />
      <AreaCard
        title="Academic catalog"
        description="Build programs and courses before opening offerings."
        icon={BookOpenIcon}
        metric={{
          label: 'programs',
          value: data.counts.programs,
          href: '/admin/academic/programs',
        }}
        links={[
          ['Departments', '/admin/academic/departments'],
          ['Programs', '/admin/academic/programs'],
          ['Program courses', '/admin/academic/program-courses'],
          ['Program memberships', '/admin/academic/program-memberships'],
          ['Academic terms', '/admin/academic/terms'],
          ['Courses', '/admin/academic/courses'],
          ['Course offerings', '/admin/academic/offerings'],
          ['Enrollments', '/admin/academic/enrollments'],
        ]}
      />
      <AreaCard
        title="Program operations"
        description="Manage the program and offering scope overview."
        icon={Layers3Icon}
        metric={{
          label: 'offerings',
          value: data.counts.offerings,
          href: '/admin/academic/offerings',
        }}
        links={[
          ['Program structure', '/admin/offerings'],
          ['Create course offering', '/admin/academic?record=offerings'],
        ]}
      />
      <AreaCard
        title="Security"
        description="Review sensitive account and access changes."
        icon={KeyRoundIcon}
        metric={{
          label: 'direct grants',
          value: data.counts.grants,
          href: '/admin/access',
        }}
        links={[
          ['Access management', '/admin/access'],
          ['Audit log', '/admin/audit'],
        ]}
      />
    </div>
  );
}
