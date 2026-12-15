'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRightIcon, BookOpenIcon } from 'lucide-react';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  LayerCard,
  LayerCardAction,
  LayerCardDescription,
  LayerCardFooter,
  LayerCardHeader,
  LayerCardPanel,
  LayerCardTitle,
  Skeleton,
  StatCard,
  StatCardDescription,
  StatCardHeader,
  StatCardLabel,
  StatCardValue,
} from '@outcometrik/ui';
import { AcademicQuery } from '../academic-query';
import { RoleAccessGate, useRoleAccess } from '../role-access';
import { SyllabusWorkspace } from '../syllabus/components';
import { getInstructorWorkspace, type InstructorOffering } from './api';

function rosterInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function InstructorOfferingCard({
  offering,
}: {
  offering: InstructorOffering;
}) {
  const activeStudents = offering.roster.filter(
    (student) => student.status === 'enrolled',
  ).length;
  const inactiveStudents = offering.roster.length - activeStudents;
  const activeRatio =
    offering.roster.length > 0
      ? Math.round((activeStudents / offering.roster.length) * 100)
      : 0;

  return (
    <LayerCard size="sm">
      <LayerCardHeader>
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-input)] border border-[var(--hairline)] bg-[var(--surface-panel)] text-[var(--accent-primary)] shadow-2xs"
          >
            <BookOpenIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <LayerCardTitle>{offering.label}</LayerCardTitle>
            <LayerCardDescription>
              {offering.course} · {offering.program} · {offering.term}
            </LayerCardDescription>
          </div>
        </div>
        <LayerCardAction className="flex flex-wrap gap-1.5">
          <Badge variant="success">{activeStudents} active</Badge>
          {inactiveStudents > 0 && (
            <Badge variant="secondary">{inactiveStudents} inactive</Badge>
          )}
        </LayerCardAction>
      </LayerCardHeader>

      <LayerCardPanel className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {activeStudents} of {offering.roster.length} enrolled active
            </span>
            <span className="tabular-mono font-semibold text-foreground">
              {activeRatio}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-300"
              style={{ width: `${activeRatio}%` }}
            />
          </div>
        </div>

        {offering.roster.length > 0 ? (
          <ul className="divide-y divide-[var(--hairline)]">
            {offering.roster.slice(0, 4).map((student) => (
              <li
                key={student.enrollment_id}
                className="flex items-center justify-between gap-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar size="sm" className="size-6 shrink-0">
                    <AvatarFallback className="bg-[var(--accent-soft)] text-[10px] font-semibold text-[var(--accent-primary)]">
                      {rosterInitials(student.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="truncate font-medium text-foreground">
                    {student.name}
                  </span>
                </div>
                <Badge
                  variant={
                    student.status === 'enrolled' ? 'success' : 'secondary'
                  }
                >
                  {student.status}
                </Badge>
              </li>
            ))}
            {offering.roster.length > 4 && (
              <li className="pt-2 text-[11px] text-muted-foreground">
                +{offering.roster.length - 4} more students in gradebook
              </li>
            )}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            No students are enrolled in this offering.
          </p>
        )}

        <SyllabusWorkspace offering={offering.id} canDraft canApprove={false} />
      </LayerCardPanel>

      <LayerCardFooter className="justify-between">
        <span className="tabular-mono">
          {offering.roster.length} roster entries
        </span>
        <Button asChild size="sm">
          <a
            href={`/instructor/gradebook?offering=${encodeURIComponent(offering.id)}`}
          >
            Open gradebook
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </a>
        </Button>
      </LayerCardFooter>
    </LayerCard>
  );
}

function InstructorOfferingsSection({
  offerings,
}: {
  offerings: InstructorOffering[];
}) {
  const enrolledCount = offerings.reduce(
    (total, offering) =>
      total +
      offering.roster.filter((student) => student.status === 'enrolled').length,
    0,
  );
  const totalRoster = offerings.reduce(
    (total, offering) => total + offering.roster.length,
    0,
  );

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard density="compact" tone="accent">
          <StatCardHeader>
            <StatCardLabel>Assigned offerings</StatCardLabel>
            <Badge variant="outline">Active term</Badge>
          </StatCardHeader>
          <StatCardValue>{offerings.length}</StatCardValue>
          <StatCardDescription>
            Courses open for mapping &amp; grading
          </StatCardDescription>
        </StatCard>
        <StatCard density="compact">
          <StatCardHeader>
            <StatCardLabel>Active students</StatCardLabel>
            <Badge variant="success">Enrolled</Badge>
          </StatCardHeader>
          <StatCardValue>{enrolledCount}</StatCardValue>
          <StatCardDescription>
            Across {offerings.length} section
            {offerings.length === 1 ? '' : 's'}
          </StatCardDescription>
        </StatCard>
        <StatCard density="compact">
          <StatCardHeader>
            <StatCardLabel>Total roster seats</StatCardLabel>
          </StatCardHeader>
          <StatCardValue>{totalRoster}</StatCardValue>
          <StatCardDescription>
            {totalRoster - enrolledCount} inactive or withdrawn
          </StatCardDescription>
        </StatCard>
      </div>

      {offerings.length > 0 ? (
        <section
          aria-labelledby="assigned-offerings-title"
          className="space-y-4"
        >
          <div>
            <h2
              id="assigned-offerings-title"
              className="text-lg font-semibold tracking-tight"
            >
              Assigned offerings
            </h2>
            <p className="text-xs text-muted-foreground">
              Manage syllabus mappings or open a section&apos;s gradebook.
            </p>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            {offerings.map((item) => (
              <InstructorOfferingCard key={item.id} offering={item} />
            ))}
          </div>
        </section>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No offerings assigned</EmptyTitle>
            <EmptyDescription>
              When an offering is assigned to you, its roster and grade
              operations will appear here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}

/**
 * Cohesive instructor workspace matching the gradebook SevenUI layout tokens,
 * presenting summary metrics, offering cards, syllabus mappings, and gradebook actions.
 */
export function InstructorDashboard() {
  const { session, allowed } = useRoleAccess('instructor');
  const workspace = useQuery({
    queryKey: ['academic', 'instructor'],
    queryFn: ({ signal }) => getInstructorWorkspace(signal),
    enabled: allowed,
  });

  return (
    <RoleAccessGate
      session={session}
      allowed={allowed}
      roleLabel="Instructor"
      loadingFallback={
        <div className="space-y-4" role="status">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <section
        aria-labelledby="instructor-page-title"
        className="flex w-full flex-col gap-5"
      >
        <header className="space-y-0.5">
          <h1
            id="instructor-page-title"
            className="text-xl font-semibold tracking-tight text-balance text-foreground"
          >
            My courses &amp; mapping
          </h1>
          <p className="text-xs text-muted-foreground">
            Offerings, rosters, syllabus structure, and gradebook access.
          </p>
        </header>

        <AcademicQuery query={workspace}>
          <AcademicQuery.Loading label="Loading your assigned offerings…" />
          <AcademicQuery.Error title="Unable to load assigned offerings" />
          <AcademicQuery.Ready<{ offerings: InstructorOffering[] }>>
            {(data) => (
              <InstructorOfferingsSection offerings={data.offerings} />
            )}
          </AcademicQuery.Ready>
        </AcademicQuery>
      </section>
    </RoleAccessGate>
  );
}
