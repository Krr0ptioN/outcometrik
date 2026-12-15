'use client';

import { memo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError } from '@outcometrik/api';
import { errorMessage } from '@outcometrik/access';
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  NativeSelect,
  NativeSelectOption,
  TableCell,
} from '@outcometrik/ui';
import {
  getGradeHistory,
  type ApprovedAssessment,
  type GradeBatch,
  type GradeRecord,
  type GradeState,
} from './api';
import {
  GRADE_STATES,
  computeNextGridCell,
  isDraftDirty,
  stateLabel,
  type GradeDraft,
} from './gradebook-math';

export interface SaveCellInput {
  cellKey: string;
  grade: GradeRecord | undefined;
  draft: GradeDraft;
  enrollmentId: string;
  assessment: ApprovedAssessment;
  batch: GradeBatch | undefined;
  studentName: string;
}

export const GradeMatrixCell = memo(function GradeMatrixCell({
  enrollmentId,
  studentName,
  enrollmentStatus,
  assessment,
  rowIndex,
  colIndex,
  rowCount,
  colCount,
  batch,
  grade,
  draftOverlay,
  cellError,
  onDraftChange,
  onDiscardDraft,
  onSaveCell,
  writesPending,
}: {
  enrollmentId: string;
  studentName: string;
  enrollmentStatus: string;
  assessment: ApprovedAssessment;
  rowIndex: number;
  colIndex: number;
  rowCount: number;
  colCount: number;
  batch: GradeBatch | undefined;
  grade: GradeRecord | undefined;
  draftOverlay: GradeDraft | undefined;
  cellError: string | null;
  onDraftChange: (cellKey: string, nextDraft: GradeDraft) => void;
  onDiscardDraft: (cellKey: string) => void;
  onSaveCell: (params: SaveCellInput) => Promise<unknown>;
  writesPending: boolean;
}) {
  const cellKey = `${enrollmentId}:${assessment.id}`;
  const defaultDraft: GradeDraft = {
    state: grade?.state ?? 'scored',
    points: grade?.points_earned ?? '',
    reason: '',
  };
  const draft = draftOverlay ?? defaultDraft;
  const { state, points, reason } = draft;
  const [showHistory, setShowHistory] = useState(false);

  const history = useQuery({
    queryKey: ['academic', 'grade-history', grade?.id],
    queryFn: ({ signal }) => getGradeHistory(grade!.id, signal),
    enabled: Boolean(grade && showHistory),
  });

  const save = useMutation({
    mutationFn: () =>
      onSaveCell({
        cellKey,
        grade,
        draft,
        enrollmentId,
        assessment,
        batch,
        studentName,
      }),
  });

  const scoreLimit = grade?.points_possible ?? assessment.points_possible;
  const batchIsReleased = Boolean(batch?.released_at);
  const correctionIsReleased = grade?.batch === batch?.id && batchIsReleased;
  const reasonRequired = Boolean(
    grade ? correctionIsReleased : batchIsReleased,
  );
  const canSave =
    enrollmentStatus === 'enrolled' && (Boolean(grade) || Boolean(batch));
  const dirty = isDraftDirty(draftOverlay, grade);

  function updateDraft(patch: Partial<GradeDraft>) {
    save.reset();
    onDraftChange(cellKey, { ...draft, ...patch });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate();
  }

  function handleCellKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && draftOverlay) {
      event.preventDefault();
      save.reset();
      onDiscardDraft(cellKey);
      return;
    }
    if (event.altKey || event.ctrlKey) {
      const next = computeNextGridCell(
        rowIndex,
        colIndex,
        rowCount,
        colCount,
        event.key,
      );
      if (next && typeof document !== 'undefined') {
        event.preventDefault();
        const target = document.querySelector<HTMLElement>(
          `[data-grid-focus="${next.rowIndex}-${next.colIndex}"]`,
        );
        target?.focus();
      }
    }
  }

  const inputIdSuffix = `${enrollmentId}-${assessment.id}`;
  const isInvalid = Boolean(cellError);

  return (
    <TableCell
      data-grid-cell={`${rowIndex}-${colIndex}`}
      className={`min-w-72 align-top ${
        isInvalid ? 'bg-destructive/5 ring-1 ring-destructive/40' : ''
      }`}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5 rounded-md border bg-muted/20 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            {grade ? (
              <span className="text-sm font-medium">
                {stateLabel(grade.state)}
                {grade.state === 'scored' && (
                  <span className="ml-1.5">
                    {grade.points_earned} / {grade.points_possible}
                  </span>
                )}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">Not entered</span>
            )}
            <div className="flex flex-wrap items-center gap-1">
              {grade?.state === 'scored' &&
                Number(grade.points_earned) === 0 && (
                  <Badge variant="secondary">Recorded zero</Badge>
                )}
              {grade?.state === 'missing' && (
                <Badge variant="secondary">Missing</Badge>
              )}
              {grade?.state === 'exempt' && (
                <Badge variant="outline">Exempt</Badge>
              )}
              {(grade?.state === 'withdrawn' ||
                enrollmentStatus === 'withdrawn') && (
                <Badge variant="secondary">Withdrawn</Badge>
              )}
              {grade?.state === 'incomplete' && (
                <Badge variant="secondary">Incomplete</Badge>
              )}
              {batch && (
                <Badge variant={batchIsReleased ? 'default' : 'outline'}>
                  {batchIsReleased ? 'Released' : 'Unreleased (draft)'}
                </Badge>
              )}
              {dirty && <Badge variant="secondary">Unsaved draft</Badge>}
              {isInvalid && <Badge variant="destructive">Invalid</Badge>}
            </div>
          </div>
          {grade && (
            <p className="text-xs text-muted-foreground">
              {grade.batch_name} · version {grade.version}
            </p>
          )}
        </div>

        <form onSubmit={submit} className="flex flex-col gap-2.5" noValidate>
          <Field>
            <FieldLabel htmlFor={`state-${inputIdSuffix}`}>
              Grade state for {studentName} ({assessment.title})
            </FieldLabel>
            <NativeSelect
              id={`state-${inputIdSuffix}`}
              data-grid-focus={`${rowIndex}-${colIndex}`}
              value={state}
              onKeyDown={handleCellKeyDown}
              onChange={(event) =>
                updateDraft({ state: event.target.value as GradeState })
              }
              disabled={!canSave || save.isPending || writesPending}
              aria-invalid={isInvalid}
            >
              {GRADE_STATES.map((item) => (
                <NativeSelectOption key={item.value} value={item.value}>
                  {item.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>

          {state === 'scored' && (
            <Field>
              <FieldLabel htmlFor={`points-${inputIdSuffix}`}>
                Points earned for {studentName} (out of {scoreLimit})
              </FieldLabel>
              <Input
                id={`points-${inputIdSuffix}`}
                type="number"
                inputMode="decimal"
                min="0"
                max={scoreLimit}
                step="0.01"
                required
                value={points}
                onKeyDown={handleCellKeyDown}
                onChange={(event) =>
                  updateDraft({ points: event.target.value })
                }
                disabled={!canSave || save.isPending || writesPending}
                aria-invalid={isInvalid}
                aria-describedby={`points-help-${inputIdSuffix}`}
              />
              <p
                id={`points-help-${inputIdSuffix}`}
                className="text-xs text-muted-foreground"
              >
                Enter 0 for a recorded zero (0 / {scoreLimit}). Missing is never
                converted to zero.
              </p>
            </Field>
          )}

          {reasonRequired && (
            <Field>
              <FieldLabel htmlFor={`reason-${inputIdSuffix}`}>
                {grade
                  ? `Correction reason for ${studentName}`
                  : `Reason for entering a released grade for ${studentName}`}
              </FieldLabel>
              <Input
                id={`reason-${inputIdSuffix}`}
                value={reason}
                onKeyDown={handleCellKeyDown}
                onChange={(event) =>
                  updateDraft({ reason: event.target.value })
                }
                maxLength={255}
                required
                disabled={!canSave || save.isPending || writesPending}
                aria-invalid={isInvalid}
                aria-describedby={`reason-help-${inputIdSuffix}`}
              />
              <p
                id={`reason-help-${inputIdSuffix}`}
                className="text-xs text-muted-foreground"
              >
                A reason is recorded in the grade history because this batch has
                been released.
              </p>
            </Field>
          )}

          {cellError && (
            <p
              id={`error-${inputIdSuffix}`}
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {cellError}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={!canSave || save.isPending || writesPending}
            >
              {save.isPending
                ? 'Saving…'
                : grade
                  ? 'Save correction'
                  : 'Save grade'}
            </Button>
            {dirty && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  save.reset();
                  onDiscardDraft(cellKey);
                }}
                disabled={save.isPending || writesPending}
              >
                Reset
              </Button>
            )}
            {grade && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowHistory((current) => !current)}
                aria-expanded={showHistory}
              >
                {showHistory ? 'Hide history' : 'History'}
              </Button>
            )}
          </div>

          {enrollmentStatus !== 'enrolled' && (
            <p className="text-xs text-muted-foreground">
              Only actively enrolled students can receive a grade.
            </p>
          )}

          {save.isError && !cellError && (
            <p role="alert" className="text-xs text-destructive">
              {save.error instanceof ApiError && save.error.kind === 'conflict'
                ? 'This grade changed while you were editing it. Refresh latest grades and review before saving again.'
                : errorMessage(save.error)}
            </p>
          )}

          {showHistory && (
            <div className="border-l pl-3 text-xs">
              {history.isPending && (
                <p role="status">Loading change history…</p>
              )}
              {history.isError && (
                <p role="alert">{errorMessage(history.error)}</p>
              )}
              {history.data?.map((entry) => (
                <p key={entry.version} className="py-1">
                  v{entry.version} · {stateLabel(entry.new_state)}
                  {entry.new_state === 'scored' &&
                    ` · ${entry.new_points_earned} points`}
                  {entry.reason && ` · ${entry.reason}`}
                  <span className="block text-muted-foreground">
                    {new Date(entry.created_at).toLocaleString()}
                  </span>
                </p>
              ))}
            </div>
          )}
        </form>
      </div>
    </TableCell>
  );
});
