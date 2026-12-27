'use client';

import Link from 'next/link';
import { defaultDashboard, SessionMenu, useSession } from '@outcometrik/access';
import { BrandCrest, Button } from '@outcometrik/ui';

const STORY = [
  {
    title: 'Grades in',
    body: 'Instructors map assessments to learning outcomes and record every grade, including zero, absent, exempt and withdrawn.',
  },
  {
    title: 'Scores out',
    body: 'Coordinators approve syllabi and publish an immutable snapshot of PO1–PO11 attainment for the program.',
  },
  {
    title: 'Every number traceable',
    body: 'Any score opens down to its courses, learning outcomes, assessments and raw grades.',
  },
] as const;

const ROLES = [
  {
    role: 'institution',
    label: 'Institution administrator',
    href: '/admin',
    body: 'Manage people, roles, the academic catalog and the audit trail.',
  },
  {
    role: 'program-coordinator',
    label: 'Program coordinator',
    href: '/coordinator',
    body: 'Approve syllabi, publish results and review cohort attainment.',
  },
  {
    role: 'instructor',
    label: 'Instructor',
    href: '/instructor',
    body: 'Map assessments, enter grades and correct published scores.',
  },
  {
    role: 'student',
    label: 'Student',
    href: '/student',
    body: 'See your published PO profile and trace it to raw grades.',
  },
] as const;

export default function Home() {
  const session = useSession();
  const data = session.data;
  const user = data?.user;
  const assigned = new Set<string>(
    session.data?.roles.map((assignment) => assignment.role),
  );
  if (session.data?.scopes.some((scope) => scope.kind === 'institution'))
    assigned.add('institution');

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 pt-6 pb-20 outline-none sm:px-6"
      >
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <BrandCrest linkComponent={Link} />
          <nav
            aria-label="Primary navigation"
            className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground"
          >
            <a
              href="#roles"
              className="transition-colors hover:text-foreground"
            >
              Choose your role
            </a>
            <SessionMenu />
          </nav>
        </header>

        <section
          className="max-w-2xl pt-6 sm:pt-12"
          aria-labelledby="page-title"
        >
          <p className="text-xs font-semibold tracking-wide text-primary">
            Outcome measurement workspace
          </p>
          <h1
            id="page-title"
            className="mt-2 text-3xl font-semibold tracking-tight text-foreground sm:text-5xl"
          >
            Outcometrik
          </h1>
          <p className="mt-3 text-base leading-relaxed text-muted-foreground">
            From a single grade to a program outcome score, with the evidence
            one click away.
          </p>
        </section>

        <section aria-labelledby="story-title">
          <h2 id="story-title" className="sr-only">
            How it works
          </h2>
          <ol className="grid gap-6 sm:grid-cols-3">
            {STORY.map((step, index) => (
              <li key={step.title} className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-primary">
                  Step {index + 1}
                </span>
                <h3 className="text-base font-semibold text-foreground">
                  {step.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section id="roles" aria-labelledby="roles-title" className="space-y-4">
          <div>
            <h2
              id="roles-title"
              className="text-xl leading-snug font-semibold tracking-tight text-foreground"
            >
              {user
                ? `Welcome, ${user.first_name || user.username}.`
                : 'Choose your role'}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {session.isPending
                ? 'Loading your roles…'
                : data
                  ? `Your default view is ${defaultDashboard(data)}.`
                  : 'Sign in to open the workspace assigned to your account.'}
            </p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {ROLES.map((entry) => {
              const available = !!user && assigned.has(entry.role);
              return (
                <li
                  key={entry.role}
                  className="flex flex-col items-start justify-between gap-4 rounded-lg border border-border bg-card p-5"
                >
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-card-foreground">
                      {entry.label}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {entry.body}
                    </p>
                  </div>
                  {available ? (
                    <Button asChild>
                      <Link href={entry.href}>Open {entry.label}</Link>
                    </Button>
                  ) : user ? (
                    <p className="text-sm text-muted-foreground">
                      Not assigned to your account.
                    </p>
                  ) : (
                    <Button asChild variant="outline">
                      <Link href="/login">Sign in</Link>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </>
  );
}
