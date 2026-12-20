import {
  ArrowUpRightIcon,
  BookOpenIcon,
  KeyRoundIcon,
  Layers3Icon,
  UsersIcon,
} from 'lucide-react';
import { Card, CardContent } from '@outcometrik/ui';
import type { Dashboard } from './api';

const areas = [
  {
    title: 'People & access',
    icon: UsersIcon,
    links: [
      ['All people', '/admin/users'],
      ['Students', '/admin/users/students'],
      ['Instructors', '/admin/users/instructors'],
      ['Coordinators', '/admin/users/coordinators'],
      ['Access management', '/admin/access'],
    ],
  },
  {
    title: 'Academic catalog',
    icon: BookOpenIcon,
    links: [
      ['Departments and courses', '/admin/academic'],
      ['Programs', '/admin/academic/programs'],
      ['Program courses', '/admin/academic/program-courses'],
      ['Academic terms', '/admin/academic/terms'],
    ],
  },
  {
    title: 'Programs & delivery',
    icon: Layers3Icon,
    links: [
      ['Program structure', '/admin/offerings'],
      ['Course offerings', '/admin/academic/offerings'],
      ['Instructor assignments', '/admin/academic/instructor-assignments'],
      ['Program memberships', '/admin/academic/program-memberships'],
      ['Enrollments', '/admin/academic/enrollments'],
    ],
  },
  {
    title: 'Security',
    icon: KeyRoundIcon,
    links: [['Audit log', '/admin/audit']],
  },
] as const;

export function AdminOverviewSections({ data }: { data: Dashboard }) {
  const metrics = [
    { label: 'Accounts', value: data.counts.users, href: '/admin/users' },
    {
      label: 'Programs',
      value: data.counts.programs,
      href: '/admin/academic/programs',
    },
    {
      label: 'Course offerings',
      value: data.counts.offerings,
      href: '/admin/offerings',
    },
    {
      label: 'Direct grants',
      value: data.counts.grants,
      href: '/admin/access',
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="institution-snapshot-title">
        <h2
          id="institution-snapshot-title"
          className="mb-2 text-sm font-semibold"
        >
          Institution snapshot
        </h2>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((metric) => (
            <Card key={metric.label} className="py-0">
              <CardContent className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">
                    {metric.label}
                  </p>
                  <p className="font-mono text-xl font-semibold tabular-nums">
                    {metric.value.toLocaleString()}
                  </p>
                </div>
                <a
                  href={metric.href}
                  aria-label={`Manage ${metric.label.toLowerCase()}`}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ArrowUpRightIcon className="size-4" aria-hidden="true" />
                </a>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="admin-areas-title">
        <h2 id="admin-areas-title" className="mb-2 text-sm font-semibold">
          Manage by area
        </h2>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {areas.map((area) => {
            const Icon = area.icon;
            return (
              <Card key={area.title} className="py-0">
                <CardContent className="px-3 py-3">
                  <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold">
                    <Icon
                      className="size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    {area.title}
                  </h3>
                  <ul className="space-y-0.5">
                    {area.links.map(([label, href]) => (
                      <li key={href}>
                        <a
                          href={href}
                          className="block rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
