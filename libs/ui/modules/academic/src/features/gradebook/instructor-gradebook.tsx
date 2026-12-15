'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@outcometrik/api';
import { errorMessage, SessionMenu, useSession } from '@outcometrik/access';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
  NativeSelect,
  NativeSelectOption,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@outcometrik/ui';
import { getInstructorWorkspace } from '../workspace/api';
import {
  correctGrade,
  createGrade,
  createGradeBatch,
  getApprovedAssessments,
  getGradeBatches,
  getGrades,
  releaseGradeBatch,
  saveGradesBulk,
  type GradeBulkItemWrite,
  type GradeCorrection,
  type GradeWrite,
} from './api';
import { CsvGradeImportCard } from './csv-grade-import-card';
import { GradeMatrixCell, type SaveCellInput } from './grade-matrix-cell';
import { GradeBatchCard } from './gradebook-batch-card';
import {
  isDraftDirty,
  makeIdempotencyKey,
  paginateRoster,
  sortRosterDeterministically,
  validateGradeDraft,
  type GradeDraft,
} from './gradebook-math';

function AccessMessage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-svh max-w-4xl flex-col gap-4 p-8">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <SessionMenu />
      </header>
      {children}
    </main>
  );
}

export function InstructorGradebook({
  embedded = false,
  defaultOfferingId = '',
}: {
  embedded?: boolean;
  defaultOfferingId?: string;
} = {}) {
  const session = useSession();
  const allowed = Boolean(
    session.data?.roles.some((assignment) => assignment.role === 'instructor'),
  );
  const queryClient = useQueryClient();
  const workspace = useQuery({
    queryKey: ['academic', 'instructor'],
    queryFn: ({ signal }) => getInstructorWorkspace(signal),
    enabled: allowed,
  });

  const [selectedOffering, setSelectedOffering] = useState(defaultOfferingId);
  const offerings = useMemo(
    () => workspace.data?.offerings ?? [],
    [workspace.data?.offerings],
  );
  const offeringId = offerings.some((item) => item.id === selectedOffering)
    ? selectedOffering
    : (offerings[0]?.id ?? '');

  const board = useQuery({
    queryKey: ['academic', 'gradebook', offeringId],
    queryFn: async ({ signal }) => {
      const [assessments, batches, grades] = await Promise.all([
        getApprovedAssessments(offeringId, signal),
        getGradeBatches(offeringId, signal),
        getGrades(offeringId, signal),
      ]);
      return { assessments, batches, grades };
    },
    enabled: allowed && Boolean(offeringId),
  });

  const [assessmentChoice, setAssessmentChoice] = useState('__all__');
  const [batchChoice, setBatchChoice] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [gradeFilter, setGradeFilter] = useState<
    'all' | 'graded' | 'needs-grade'
  >('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [drafts, setDrafts] = useState<Record<string, GradeDraft>>({});
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [gradeSaveMessage, setGradeSaveMessage] = useState('');
  const [conflictAlertMessage, setConflictAlertMessage] = useState('');

  const active = board.data;
  const assessments = useMemo(
    () => active?.assessments ?? [],
    [active?.assessments],
  );
  const batches = useMemo(() => active?.batches ?? [], [active?.batches]);

  const visibleAssessments = useMemo(
    () =>
      assessmentChoice === '__all__' ||
      !assessments.some((item) => item.id === assessmentChoice)
        ? assessments
        : assessments.filter((item) => item.id === assessmentChoice),
    [assessments, assessmentChoice],
  );

  const selectedBatch =
    batches.find((item) => item.id === batchChoice) ?? batches[0];
  const selectedOfferingData = offerings.find((item) => item.id === offeringId);
  const sortedRoster = useMemo(
    () => sortRosterDeterministically(selectedOfferingData?.roster ?? []),
    [selectedOfferingData?.roster],
  );

  const gradesByCell = useMemo(
    () =>
      new Map(
        (active?.grades ?? []).map((grade) => [
          `${grade.enrollment}:${grade.assessment}`,
          grade,
        ]),
      ),
    [active?.grades],
  );

  const { gradedCount, needsGradeCount, filteredRoster } = useMemo(() => {
    const isFullyGraded = (enrollmentId: string) =>
      visibleAssessments.length > 0 &&
      visibleAssessments.every((asmt) =>
        gradesByCell.has(`${enrollmentId}:${asmt.id}`),
      );
    const isAnyGraded = (enrollmentId: string) =>
      visibleAssessments.some((asmt) =>
        gradesByCell.has(`${enrollmentId}:${asmt.id}`),
      );

    let graded = 0;
    let needsGrade = 0;
    const searchNeedle = studentSearch.trim().toLocaleLowerCase();
    const filtered = sortedRoster.filter((student) => {
      if (isAnyGraded(student.enrollment_id)) graded += 1;
      if (
        student.status === 'enrolled' &&
        !isFullyGraded(student.enrollment_id)
      ) {
        needsGrade += 1;
      }
      if (!student.name.toLocaleLowerCase().includes(searchNeedle)) {
        return false;
      }
      if (gradeFilter === 'graded') return isAnyGraded(student.enrollment_id);
      if (gradeFilter === 'needs-grade') {
        return (
          student.status === 'enrolled' && !isFullyGraded(student.enrollment_id)
        );
      }
      return true;
    });

    return {
      gradedCount: graded,
      needsGradeCount: needsGrade,
      filteredRoster: filtered,
    };
  }, [
    sortedRoster,
    visibleAssessments,
    gradesByCell,
    studentSearch,
    gradeFilter,
  ]);

  const pagination = useMemo(
    () => paginateRoster(filteredRoster, page, pageSize),
    [filteredRoster, page, pageSize],
  );
  const visibleRoster = pagination.items;

  const boardKey = useMemo(
    () => ['academic', 'gradebook', offeringId] as const,
    [offeringId],
  );
  const workspaceKey = useMemo(() => ['academic', 'instructor'] as const, []);

  const dirtyCellKeys = useMemo(
    () =>
      Object.keys(drafts).filter((key) =>
        isDraftDirty(drafts[key], gradesByCell.get(key)),
      ),
    [drafts, gradesByCell],
  );

  const setCellDraft = useCallback((cellKey: string, nextDraft: GradeDraft) => {
    setDrafts((prev) => ({ ...prev, [cellKey]: nextDraft }));
    setCellErrors((prev) => {
      if (!(cellKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[cellKey];
      return copy;
    });
  }, []);

  const discardCellDraft = useCallback((cellKey: string) => {
    setDrafts((prev) => {
      if (!(cellKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[cellKey];
      return copy;
    });
    setCellErrors((prev) => {
      if (!(cellKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[cellKey];
      return copy;
    });
  }, []);

  const refreshBoard = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: boardKey }),
      queryClient.invalidateQueries({ queryKey: workspaceKey }),
    ]);
  }, [queryClient, boardKey, workspaceKey]);

  const refreshLatestGrades = useCallback(async () => {
    setConflictAlertMessage('');
    setGradeSaveMessage('Refreshed latest grades from server.');
    await refreshBoard();
  }, [refreshBoard]);

  const saveGrade = useMutation({
    mutationFn: async (input: SaveCellInput) => {
      const scoreLimit =
        input.grade?.points_possible ?? input.assessment.points_possible;
      const batchIsReleased = Boolean(input.batch?.released_at);
      const correctionIsReleased =
        input.grade?.batch === input.batch?.id && batchIsReleased;
      const reasonRequired = Boolean(
        input.grade ? correctionIsReleased : batchIsReleased,
      );
      const check = validateGradeDraft({
        draft: input.draft,
        scoreLimit,
        reasonRequired,
      });
      if (!check.valid) {
        setCellErrors((prev) => ({
          ...prev,
          [input.cellKey]: check.error ?? 'Invalid grade value.',
        }));
        throw new Error(check.error ?? 'Invalid grade value.');
      }

      const points =
        input.draft.state === 'scored' ? input.draft.points.trim() : null;
      if (input.grade) {
        const body: GradeCorrection = {
          expected_version: input.grade.version,
          state: input.draft.state,
          points_earned: points,
          reason: input.draft.reason.trim(),
        };
        return correctGrade(input.grade.id, body);
      }
      const body: GradeWrite = {
        enrollment: input.enrollmentId,
        assessment: input.assessment.id,
        batch: input.batch?.id ?? '',
        state: input.draft.state,
        points_earned: points,
        reason: input.draft.reason.trim(),
      };
      return createGrade(body);
    },
    onMutate: () => {
      setGradeSaveMessage('');
      setConflictAlertMessage('');
    },
    onSuccess: async (_, input) => {
      discardCellDraft(input.cellKey);
      const action = input.grade ? 'Grade correction saved' : 'Grade saved';
      setGradeSaveMessage(
        `${action} for ${input.studentName} (${input.assessment.title}).`,
      );
      await refreshBoard();
    },
    onError: (error, input) => {
      if (error instanceof ApiError && error.kind === 'conflict') {
        const msg = `${input.studentName}'s grade for ${input.assessment.title} changed while you were editing it (HTTP 409 Conflict). Refresh latest grades and review before saving again.`;
        setConflictAlertMessage(msg);
        setGradeSaveMessage(msg);
        void queryClient.invalidateQueries({ queryKey: boardKey });
      }
    },
  });

  const handleSaveCell = useCallback(
    (params: SaveCellInput) => saveGrade.mutateAsync(params),
    [saveGrade],
  );

  const bulkSaveMutation = useMutation({
    mutationFn: async () => {
      if (!dirtyCellKeys.length || !selectedBatch) {
        return null;
      }
      const nextErrors: Record<string, string> = {};
      const items: GradeBulkItemWrite[] = [];

      for (const cellKey of dirtyCellKeys) {
        const [enrollmentId, assessmentId] = cellKey.split(':');
        const asmt = assessments.find((a) => a.id === assessmentId);
        const student = sortedRoster.find(
          (s) => s.enrollment_id === enrollmentId,
        );
        if (!asmt || !student || student.status !== 'enrolled') continue;

        const existing = gradesByCell.get(cellKey);
        const draft = drafts[cellKey];
        if (!draft) continue;

        const targetBatch = existing
          ? batches.find((b) => b.id === existing.batch)
          : selectedBatch;
        const scoreLimit = existing?.points_possible ?? asmt.points_possible;
        const batchIsReleased = Boolean(targetBatch?.released_at);
        const correctionIsReleased =
          existing?.batch === targetBatch?.id && batchIsReleased;
        const reasonRequired = Boolean(
          existing ? correctionIsReleased : batchIsReleased,
        );

        const check = validateGradeDraft({
          draft,
          scoreLimit,
          reasonRequired,
        });
        if (!check.valid) {
          nextErrors[cellKey] =
            `${student.name} (${asmt.title}): ${check.error ?? 'Invalid grade.'}`;
          continue;
        }

        items.push({
          enrollment: enrollmentId,
          assessment: assessmentId,
          batch: existing?.batch ?? selectedBatch.id,
          state: draft.state,
          points_earned: draft.state === 'scored' ? draft.points.trim() : null,
          reason: draft.reason.trim(),
          ...(existing ? { expected_version: existing.version } : {}),
        });
      }

      if (Object.keys(nextErrors).length > 0) {
        setCellErrors((prev) => ({ ...prev, ...nextErrors }));
        throw new Error(
          'Fix validation errors in highlighted cells before bulk saving.',
        );
      }

      return saveGradesBulk({
        offering: offeringId,
        expected_input_revision: selectedOfferingData?.input_revision,
        idempotency_key: makeIdempotencyKey(offeringId),
        items,
      });
    },
    onMutate: () => {
      setGradeSaveMessage('');
      setConflictAlertMessage('');
    },
    onSuccess: async (result) => {
      if (!result) return;
      setDrafts({});
      setCellErrors({});
      setGradeSaveMessage(
        `Saved ${result.grades.length} grade change${result.grades.length === 1 ? '' : 's'} (revision v${result.input_revision}).`,
      );
      await refreshBoard();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.kind === 'conflict') {
        const msg =
          'Gradebook revision conflict (HTTP 409): one or more grades were modified concurrently. Refresh latest grades and retry your changes.';
        setConflictAlertMessage(msg);
        setGradeSaveMessage(msg);
      }
    },
  });

  const addBatch = useMutation({
    mutationFn: (name: string) => createGradeBatch(offeringId, name),
    onSuccess: async (created) => {
      setBatchChoice(created.id);
      await queryClient.invalidateQueries({ queryKey: boardKey });
    },
  });

  const release = useMutation({
    mutationFn: (batchId: string) => releaseGradeBatch(batchId),
    onSuccess: async () => {
      await refreshBoard();
    },
  });

  const handleCreateBatch = useCallback(
    (name: string) => addBatch.mutateAsync(name),
    [addBatch],
  );
  const handleReleaseBatch = useCallback(
    (batchId: string) => release.mutateAsync(batchId),
    [release],
  );

  const writesPending =
    saveGrade.isPending ||
    bulkSaveMutation.isPending ||
    addBatch.isPending ||
    release.isPending;

  if (session.isPending || (allowed && workspace.isPending)) {
    return (
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-8" role="status">
        <span className="sr-only">Loading gradebook…</span>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-72 w-full" />
      </main>
    );
  }
  if (!session.data?.user) {
    return (
      <AccessMessage title="Sign in to continue.">
        <a href="/login">Go to sign in →</a>
      </AccessMessage>
    );
  }
  if (!allowed) {
    return (
      <AccessMessage title="Instructor access required.">
        <p>This account has no active instructor role.</p>
      </AccessMessage>
    );
  }
  if (workspace.isError) {
    return (
      <AccessMessage title="Could not load your offerings.">
        <p role="alert">{errorMessage(workspace.error)}</p>
      </AccessMessage>
    );
  }

  const errorList = Object.entries(cellErrors);
  const Container = embedded ? 'section' : 'main';

  return (
    <Container
      aria-label={embedded ? 'Gradebook operations' : undefined}
      className={
        embedded
          ? 'flex flex-col gap-6'
          : 'mx-auto flex min-h-svh max-w-7xl flex-col gap-6 p-6 md:p-8'
      }
    >
      {!embedded && (
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">Teaching workspace</p>
            <h1 className="text-3xl font-semibold">Gradebook</h1>
          </div>
          <SessionMenu />
        </header>
      )}
      {offerings.length === 0 ? (
        <p>No offerings are assigned to this account.</p>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Offering and assessment columns</CardTitle>
              <CardDescription>
                View all approved assessments side-by-side in the roster matrix
                or focus on a single assessment column. Zero is a real measured
                score; missing and exempt states remain distinct.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="gradebook-offering">Offering</FieldLabel>
                <NativeSelect
                  id="gradebook-offering"
                  value={offeringId}
                  onChange={(event) => {
                    setGradeSaveMessage('');
                    setConflictAlertMessage('');
                    setDrafts({});
                    setCellErrors({});
                    setPage(1);
                    setSelectedOffering(event.target.value);
                  }}
                  disabled={writesPending}
                >
                  {offerings.map((item) => (
                    <NativeSelectOption key={item.id} value={item.id}>
                      {item.label} · {item.course} · {item.term}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="gradebook-assessment">
                  Approved assessment columns
                </FieldLabel>
                <NativeSelect
                  id="gradebook-assessment"
                  value={assessmentChoice}
                  onChange={(event) => {
                    setGradeSaveMessage('');
                    setAssessmentChoice(event.target.value);
                  }}
                  disabled={
                    !assessments.length || board.isPending || writesPending
                  }
                >
                  {assessments.length > 0 ? (
                    <>
                      <NativeSelectOption value="__all__">
                        All approved assessments ({assessments.length})
                      </NativeSelectOption>
                      {assessments.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.title} · {item.points_possible} points
                        </NativeSelectOption>
                      ))}
                    </>
                  ) : (
                    <NativeSelectOption value="">
                      No approved assessments
                    </NativeSelectOption>
                  )}
                </NativeSelect>
              </Field>
              {visibleAssessments.length > 0 && (
                <p className="text-sm text-muted-foreground md:col-span-2">
                  {selectedOfferingData?.course} · showing{' '}
                  {visibleAssessments.length} approved assessment
                  {visibleAssessments.length === 1 ? '' : 's'} (
                  {visibleAssessments
                    .map(
                      (a) => `${a.title}: maximum score ${a.points_possible}`,
                    )
                    .join(' · ')}
                  )
                </p>
              )}
            </CardContent>
          </Card>

          {board.isPending && <p role="status">Loading gradebook…</p>}
          {board.isError && <p role="alert">{errorMessage(board.error)}</p>}
          {board.data && assessments.length === 0 && (
            <Alert>
              <AlertDescription>
                No approved assessments are available for this offering. Ask
                your coordinator to finish the syllabus assessment setup before
                entering grades.
              </AlertDescription>
            </Alert>
          )}

          {board.data && assessments.length > 0 && (
            <>
              <GradeBatchCard
                batches={batches}
                selectedBatch={selectedBatch}
                writesPending={writesPending}
                releasePending={release.isPending}
                releaseError={release.isError ? release.error : null}
                addBatchPending={addBatch.isPending}
                addBatchError={addBatch.isError ? addBatch.error : null}
                onSelectBatch={setBatchChoice}
                onCreateBatch={handleCreateBatch}
                onReleaseBatch={handleReleaseBatch}
              />

              <CsvGradeImportCard
                key={offeringId}
                offeringId={offeringId}
                batches={batches}
                onImported={refreshBoard}
              />

              {selectedBatch &&
                visibleAssessments.length > 0 &&
                selectedOfferingData && (
                  <Card>
                    <CardHeader className="flex flex-wrap items-start justify-between gap-4 sm:flex-row">
                      <div>
                        <CardTitle>
                          {visibleAssessments.length === 1
                            ? `${visibleAssessments[0].title} roster`
                            : 'Roster × assessment gradebook matrix'}
                        </CardTitle>
                        <CardDescription>
                          {selectedOfferingData.label} · {selectedBatch.name} ·{' '}
                          {sortedRoster.length} students ·{' '}
                          {visibleAssessments.length} assessment column
                          {visibleAssessments.length === 1 ? '' : 's'}
                          {selectedOfferingData.input_revision !== undefined &&
                            ` · revision v${selectedOfferingData.input_revision}`}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">
                          {dirtyCellKeys.length} unsaved cell
                          {dirtyCellKeys.length === 1 ? '' : 's'}
                        </Badge>
                        <Button
                          type="button"
                          onClick={() => bulkSaveMutation.mutate()}
                          disabled={
                            !dirtyCellKeys.length ||
                            writesPending ||
                            !selectedBatch
                          }
                        >
                          {bulkSaveMutation.isPending
                            ? 'Saving changes…'
                            : `Save all changes (${dirtyCellKeys.length})`}
                        </Button>
                        {dirtyCellKeys.length > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setDrafts({});
                              setCellErrors({});
                            }}
                            disabled={writesPending}
                          >
                            Discard drafts
                          </Button>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="mb-5 grid gap-3 sm:grid-cols-3">
                        <div className="rounded-md border p-3">
                          <p className="text-sm text-muted-foreground">
                            Roster
                          </p>
                          <p className="text-2xl font-semibold">
                            {sortedRoster.length}
                          </p>
                        </div>
                        <div className="rounded-md border p-3">
                          <p className="text-sm text-muted-foreground">
                            Grades entered
                          </p>
                          <p className="text-2xl font-semibold">
                            {gradedCount}
                          </p>
                        </div>
                        <div className="rounded-md border p-3">
                          <p className="text-sm text-muted-foreground">
                            Needs a grade
                          </p>
                          <p className="text-2xl font-semibold">
                            {needsGradeCount}
                          </p>
                        </div>
                      </div>

                      <div className="mb-4 grid gap-4 sm:grid-cols-3">
                        <Field>
                          <FieldLabel htmlFor="gradebook-student-search">
                            Find a student
                          </FieldLabel>
                          <Input
                            id="gradebook-student-search"
                            type="search"
                            value={studentSearch}
                            onChange={(event) => {
                              setPage(1);
                              setStudentSearch(event.target.value);
                            }}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="gradebook-grade-filter">
                            Show students
                          </FieldLabel>
                          <NativeSelect
                            id="gradebook-grade-filter"
                            value={gradeFilter}
                            onChange={(event) => {
                              setPage(1);
                              setGradeFilter(
                                event.target.value as typeof gradeFilter,
                              );
                            }}
                          >
                            <NativeSelectOption value="all">
                              All students
                            </NativeSelectOption>
                            <NativeSelectOption value="needs-grade">
                              Needs a grade (enrolled)
                            </NativeSelectOption>
                            <NativeSelectOption value="graded">
                              Grade entered
                            </NativeSelectOption>
                          </NativeSelect>
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="gradebook-page-size">
                            Rows per page
                          </FieldLabel>
                          <NativeSelect
                            id="gradebook-page-size"
                            value={String(pageSize)}
                            onChange={(event) => {
                              setPage(1);
                              setPageSize(Number(event.target.value));
                            }}
                          >
                            {[5, 10, 25, 50].map((size) => (
                              <NativeSelectOption
                                key={size}
                                value={String(size)}
                              >
                                {size} students per page
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        </Field>
                      </div>

                      <p className="mb-3 text-xs text-muted-foreground">
                        Keyboard navigation: Use Tab to move between fields,
                        Alt+Arrow keys (or Ctrl+Arrow keys) to jump across
                        student rows and assessment columns, Enter to save a
                        cell, and Escape to reset an unsaved cell draft.
                      </p>

                      {conflictAlertMessage && (
                        <Alert variant="destructive" className="mb-4">
                          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                            <span role="alert" className="font-medium">
                              {conflictAlertMessage}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void refreshLatestGrades()}
                            >
                              Refresh latest grades
                            </Button>
                          </AlertDescription>
                        </Alert>
                      )}

                      {errorList.length > 0 && (
                        <Alert variant="destructive" className="mb-4">
                          <AlertDescription>
                            <div role="alert" className="flex flex-col gap-1">
                              <p className="font-medium">
                                Grade validation failed ({errorList.length} cell
                                {errorList.length === 1 ? '' : 's'}). Valid
                                drafts remain preserved:
                              </p>
                              <ul className="list-disc pl-5 text-xs">
                                {errorList.map(([key, msg]) => (
                                  <li key={key}>{msg}</li>
                                ))}
                              </ul>
                            </div>
                          </AlertDescription>
                        </Alert>
                      )}

                      {bulkSaveMutation.isError &&
                        !conflictAlertMessage &&
                        errorList.length === 0 && (
                          <p
                            role="alert"
                            className="mb-3 text-sm text-destructive"
                          >
                            {errorMessage(bulkSaveMutation.error)}
                          </p>
                        )}

                      {gradeSaveMessage && (
                        <p
                          role="status"
                          aria-live="polite"
                          className="mb-3 text-sm text-muted-foreground"
                        >
                          {gradeSaveMessage}
                        </p>
                      )}

                      {sortedRoster.length > 0 ? (
                        filteredRoster.length > 0 ? (
                          <>
                            <div className="overflow-x-auto">
                              <Table aria-label="Instructor gradebook matrix">
                                <TableHeader>
                                  <TableRow>
                                    <TableHead scope="col">Student</TableHead>
                                    <TableHead scope="col">
                                      Enrollment
                                    </TableHead>
                                    {visibleAssessments.map((asmt) => (
                                      <TableHead key={asmt.id} scope="col">
                                        <div className="flex flex-col gap-0.5">
                                          <span>{asmt.title}</span>
                                          <span className="text-xs font-normal text-muted-foreground">
                                            Max {asmt.points_possible} pts
                                          </span>
                                        </div>
                                      </TableHead>
                                    ))}
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {visibleRoster.map((student, rowIdx) => (
                                    <TableRow key={student.enrollment_id}>
                                      <TableCell className="min-w-44 align-top font-medium">
                                        {student.name}
                                      </TableCell>
                                      <TableCell className="align-top">
                                        <Badge
                                          variant={
                                            student.status === 'enrolled'
                                              ? 'outline'
                                              : 'secondary'
                                          }
                                        >
                                          {student.status}
                                        </Badge>
                                      </TableCell>
                                      {visibleAssessments.map(
                                        (asmt, colIdx) => {
                                          const cellKey = `${student.enrollment_id}:${asmt.id}`;
                                          const existing =
                                            gradesByCell.get(cellKey);
                                          const cellBatch = existing
                                            ? batches.find(
                                                (b) => b.id === existing.batch,
                                              )
                                            : selectedBatch;
                                          return (
                                            <GradeMatrixCell
                                              key={`${cellKey}-${existing?.version ?? 0}`}
                                              enrollmentId={
                                                student.enrollment_id
                                              }
                                              studentName={student.name}
                                              enrollmentStatus={student.status}
                                              assessment={asmt}
                                              rowIndex={rowIdx}
                                              colIndex={colIdx}
                                              rowCount={visibleRoster.length}
                                              colCount={
                                                visibleAssessments.length
                                              }
                                              batch={cellBatch}
                                              grade={existing}
                                              draftOverlay={drafts[cellKey]}
                                              cellError={
                                                cellErrors[cellKey] ?? null
                                              }
                                              onDraftChange={setCellDraft}
                                              onDiscardDraft={discardCellDraft}
                                              onSaveCell={handleSaveCell}
                                              writesPending={writesPending}
                                            />
                                          );
                                        },
                                      )}
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>

                            <div
                              className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm"
                              aria-label="Roster pagination"
                            >
                              <p className="text-muted-foreground">
                                Page {pagination.currentPage} of{' '}
                                {pagination.totalPages} ({pagination.totalItems}{' '}
                                matching student
                                {pagination.totalItems === 1 ? '' : 's'})
                              </p>
                              <div className="flex items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setPage((p) => Math.max(1, p - 1))
                                  }
                                  disabled={pagination.currentPage <= 1}
                                >
                                  Previous page
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setPage((p) =>
                                      Math.min(pagination.totalPages, p + 1),
                                    )
                                  }
                                  disabled={
                                    pagination.currentPage >=
                                    pagination.totalPages
                                  }
                                >
                                  Next page
                                </Button>
                              </div>
                            </div>
                          </>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            No students match the current search and grade
                            filters.
                          </p>
                        )
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          No students are enrolled in this offering.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                )}
            </>
          )}
        </>
      )}
      {!embedded && (
        <Button asChild variant="outline" className="self-start">
          <a href="/instructor">Back to instructor dashboard</a>
        </Button>
      )}
    </Container>
  );
}
