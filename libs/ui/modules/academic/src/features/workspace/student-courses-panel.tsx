'use client';

import { useQuery } from '@tanstack/react-query';
import { BookOpenIcon } from 'lucide-react';
import {
  Badge,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  LayerCard,
  LayerCardAction,
  LayerCardDescription,
  LayerCardHeader,
  LayerCardPanel,
  LayerCardTitle,
  Skeleton,
} from '@outcometrik/ui';
import { AcademicQuery } from '../academic-query';
import { StudentGradeSummary } from '../gradebook/components';
import { RoleAccessGate, useRoleAccess } from '../role-access';
import { getStudentWorkspace, type StudentCourse } from './api';

/**
 * Student enrolled courses and released grade summary panel styled with Coursewell cards.
 */
export function StudentCoursesPanel() {
  const { session, allowed } = useRoleAccess('student');
  const workspace = useQuery({
    queryKey: ['academic', 'student'],
    queryFn: ({ signal }) => getStudentWorkspace(signal),
    enabled: allowed,
  });

  return (
    <RoleAccessGate
      session={session}
      allowed={allowed}
      roleLabel="Student"
      loadingFallback={
        <div className="space-y-4" role="status">
          <Skeleton className="h-12 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <AcademicQuery query={workspace}>
          <AcademicQuery.Loading label="Loading your courses…" />
          <AcademicQuery.Error title="Unable to load your courses" />
          <AcademicQuery.Ready<{
            courses: StudentCourse[];
            outcomes: unknown[];
          }>>
            {(data) =>
              data.courses.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No enrolled courses yet</EmptyTitle>
                    <EmptyDescription>
                      You are not enrolled in any course offerings yet.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <section
                  aria-labelledby="my-courses-title"
                  className="space-y-3"
                >
                  <h2
                    id="my-courses-title"
                    className="text-lg font-semibold tracking-tight"
                  >
                    Enrolled offerings
                  </h2>
                  <div className="grid gap-4 md:grid-cols-2">
                    {data.courses.map((course) => (
                      <LayerCard key={course.enrollment_id} size="sm">
                        <LayerCardHeader>
                          <div className="flex items-start gap-3">
                            <span
                              aria-hidden="true"
                              className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-input)] border border-[var(--hairline)] bg-[var(--surface-panel)] text-[var(--accent-primary)] shadow-2xs"
                            >
                              <BookOpenIcon className="size-4" />
                            </span>
                            <div className="min-w-0">
                              <LayerCardTitle>
                                {course.course_code} · {course.section}
                              </LayerCardTitle>
                              <LayerCardDescription>
                                {course.course}
                              </LayerCardDescription>
                            </div>
                          </div>
                          <LayerCardAction>
                            <Badge
                              variant={
                                course.enrollment_status === 'enrolled'
                                  ? 'success'
                                  : 'secondary'
                              }
                            >
                              {course.enrollment_status}
                            </Badge>
                          </LayerCardAction>
                        </LayerCardHeader>
                        <LayerCardPanel className="text-xs text-muted-foreground">
                          {course.program} · {course.term}
                        </LayerCardPanel>
                      </LayerCard>
                    ))}
                  </div>
                </section>
              )
            }
          </AcademicQuery.Ready>
        </AcademicQuery>
        <StudentGradeSummary />
      </div>
    </RoleAccessGate>
  );
}
