'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { errorMessage } from '@outcometrik/access';
import { Alert, AlertDescription, Badge, Button } from '@outcometrik/ui';
import {
  getProgramOutcomeSets,
  getSyllabusMappingValidation,
  replaceAssessmentLOMappings,
  replaceLOPOMappings,
  type Syllabus,
} from './api';
import {
  ALoMatrixSection,
  LoPoMatrixSection,
  TraceabilitySummarySection,
} from './syllabus-mapping-matrices';
import {
  buildALoBaseline,
  buildLoPoBaseline,
  computeLiveMappingDiagnostics,
  getNextMatrixCellCoord,
  isALoCellDirty,
  isLoPoCellDirty,
  isVersionConflictError,
} from './syllabus-validation';

export function SyllabusMappingStudio({
  version,
  canDraft,
  programId,
  activePoSetVersion,
  initialALoOverrides,
  initialLoPoOverrides,
  onSaved,
}: {
  version: Syllabus;
  canDraft: boolean;
  programId?: string;
  activePoSetVersion?: number | null;
  initialALoOverrides?: Record<string, string>;
  initialLoPoOverrides?: Record<string, string>;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const valKey = useMemo(
    () => [
      'academic',
      'syllabus-mapping-validation',
      version.id,
      version.mapping_revision ?? 1,
    ],
    [version.id, version.mapping_revision],
  );
  const validationQuery = useQuery({
    queryKey: valKey,
    queryFn: ({ signal }) => getSyllabusMappingValidation(version.id, signal),
  });
  const poSetsQuery = useQuery({
    queryKey: ['academic', 'po-sets', programId],
    queryFn: ({ signal }) => getProgramOutcomeSets(programId ?? '', signal),
    enabled: Boolean(programId) && activePoSetVersion === undefined,
  });

  const [aLoOverridesBySyllabus, setALoOverridesBySyllabus] = useState<
    Record<string, Record<string, string>>
  >(() => (initialALoOverrides ? { [version.id]: initialALoOverrides } : {}));
  const [loPoOverridesBySyllabus, setLoPoOverridesBySyllabus] = useState<
    Record<string, Record<string, string>>
  >(() => (initialLoPoOverrides ? { [version.id]: initialLoPoOverrides } : {}));

  const aLoBaseline = useMemo(() => buildALoBaseline(version), [version]);
  const loPoBaseline = useMemo(() => buildLoPoBaseline(version), [version]);
  const aLoOverrides = aLoOverridesBySyllabus[version.id] ?? {};
  const loPoOverrides = loPoOverridesBySyllabus[version.id] ?? {};

  const report = validationQuery.data;
  const programOutcomes = useMemo(
    () =>
      (report?.po_statuses ?? []).map((po) => ({
        id: po.program_outcome_id,
        code: po.code,
      })),
    [report?.po_statuses],
  );

  const { aLoDraft, dirtyALoCount } = useMemo(() => {
    const draft: Record<string, string> = {};
    let dirty = 0;
    for (const assessment of version.assessments) {
      for (const lo of version.learning_outcomes) {
        const key = `${assessment.id}:${lo.id}`;
        const baseVal = aLoBaseline[key] ?? '';
        const val = key in aLoOverrides ? aLoOverrides[key] : baseVal;
        draft[key] = val;
        if (isALoCellDirty(val, baseVal)) dirty += 1;
      }
    }
    return { aLoDraft: draft, dirtyALoCount: dirty };
  }, [
    version.assessments,
    version.learning_outcomes,
    aLoBaseline,
    aLoOverrides,
  ]);

  const { loPoDraft, dirtyLoPoCount } = useMemo(() => {
    const draft: Record<string, string> = {};
    let dirty = 0;
    for (const lo of version.learning_outcomes) {
      for (const po of programOutcomes) {
        const key = `${lo.id}:${po.id}`;
        const baseVal = loPoBaseline[key] ?? '';
        const val = key in loPoOverrides ? loPoOverrides[key] : baseVal;
        draft[key] = val;
        if (isLoPoCellDirty(val, baseVal)) dirty += 1;
      }
    }
    return { loPoDraft: draft, dirtyLoPoCount: dirty };
  }, [version.learning_outcomes, programOutcomes, loPoBaseline, loPoOverrides]);

  const resolvedActivePoSetVersion =
    activePoSetVersion !== undefined
      ? activePoSetVersion
      : poSetsQuery.data?.find((item) => item.active)?.version;

  const liveDiagnostics = useMemo(
    () =>
      computeLiveMappingDiagnostics({
        version,
        programOutcomes,
        aLoDraft,
        loPoDraft,
        activePoSetVersion: resolvedActivePoSetVersion,
      }),
    [version, programOutcomes, aLoDraft, loPoDraft, resolvedActivePoSetVersion],
  );

  const aLoMutation = useMutation({
    mutationFn: (
      mappings: Array<{
        assessment: string;
        learning_outcome: string;
        weight: string;
      }>,
    ) =>
      replaceAssessmentLOMappings(
        version.id,
        version.mapping_revision ?? 1,
        mappings,
      ),
    onSuccess: async () => {
      setALoOverridesBySyllabus((prev) => {
        const next = { ...prev };
        delete next[version.id];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: valKey });
      onSaved();
    },
  });

  const loPoMutation = useMutation({
    mutationFn: (
      mappings: Array<{
        learning_outcome: string;
        program_outcome: string;
        weight: number;
      }>,
    ) =>
      replaceLOPOMappings(version.id, version.mapping_revision ?? 1, mappings),
    onSuccess: async () => {
      setLoPoOverridesBySyllabus((prev) => {
        const next = { ...prev };
        delete next[version.id];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: valKey });
      onSaved();
    },
  });

  const editable = canDraft && version.status === 'draft';
  const hasConflict =
    (aLoMutation.isError && isVersionConflictError(aLoMutation.error)) ||
    (loPoMutation.isError && isVersionConflictError(loPoMutation.error));
  const isSaving = aLoMutation.isPending || loPoMutation.isPending;
  const totalDirtyCount = dirtyALoCount + dirtyLoPoCount;

  const versionStateLabel =
    version.status === 'draft'
      ? canDraft
        ? 'Draft (editable)'
        : 'Draft (read-only)'
      : version.status === 'approved'
        ? 'Approved (locked / read-only)'
        : 'Retired (read-only)';

  const syncStateLabel = hasConflict
    ? 'Version conflict (409)'
    : isSaving
      ? 'Saving…'
      : totalDirtyCount > 0
        ? 'Unsaved changes'
        : `Saved (Revision v${version.mapping_revision ?? 1})`;

  const loDiagMap = useMemo(
    () => new Map(liveDiagnostics.loDiagnostics.map((item) => [item.id, item])),
    [liveDiagnostics.loDiagnostics],
  );
  const poDiagMap = useMemo(
    () => new Map(liveDiagnostics.poDiagnostics.map((item) => [item.id, item])),
    [liveDiagnostics.poDiagnostics],
  );

  const updateALoCell = useCallback(
    (cellKey: string, value: string) => {
      setALoOverridesBySyllabus((prev) => ({
        ...prev,
        [version.id]: {
          ...(prev[version.id] ?? {}),
          [cellKey]: value,
        },
      }));
    },
    [version.id],
  );

  const updateLoPoCell = useCallback(
    (cellKey: string, value: string) => {
      setLoPoOverridesBySyllabus((prev) => ({
        ...prev,
        [version.id]: {
          ...(prev[version.id] ?? {}),
          [cellKey]: value,
        },
      }));
    },
    [version.id],
  );

  const discardALoDraft = useCallback(() => {
    setALoOverridesBySyllabus((prev) => {
      const next = { ...prev };
      delete next[version.id];
      return next;
    });
    aLoMutation.reset();
  }, [version.id, aLoMutation]);

  const discardLoPoDraft = useCallback(() => {
    setLoPoOverridesBySyllabus((prev) => {
      const next = { ...prev };
      delete next[version.id];
      return next;
    });
    loPoMutation.reset();
  }, [version.id, loPoMutation]);

  const handleRefreshAfterConflict = useCallback(() => {
    aLoMutation.reset();
    loPoMutation.reset();
    void queryClient.invalidateQueries({ queryKey: valKey });
    onSaved();
  }, [aLoMutation, loPoMutation, queryClient, valKey, onSaved]);

  const handleMatrixKeyDown = useCallback(
    (
      event: KeyboardEvent<HTMLInputElement>,
      prefix: 'alo' | 'lopo',
      rowIndex: number,
      colIndex: number,
      rowCount: number,
      colCount: number,
    ) => {
      const { key } = event;
      if (
        key !== 'ArrowUp' &&
        key !== 'ArrowDown' &&
        key !== 'ArrowLeft' &&
        key !== 'ArrowRight'
      ) {
        return;
      }
      const input = event.currentTarget;
      if (
        !event.altKey &&
        !event.ctrlKey &&
        key === 'ArrowLeft' &&
        input.selectionStart !== null &&
        input.selectionStart > 0
      ) {
        return;
      }
      if (
        !event.altKey &&
        !event.ctrlKey &&
        key === 'ArrowRight' &&
        input.selectionEnd !== null &&
        input.selectionEnd < input.value.length
      ) {
        return;
      }
      const next = getNextMatrixCellCoord(
        rowIndex,
        colIndex,
        rowCount,
        colCount,
        key,
      );
      if (!next) return;
      event.preventDefault();
      const target = input
        .closest('table')
        ?.querySelector<HTMLElement>(
          `[data-matrix-cell="${prefix}-${next.rowIndex}-${next.colIndex}"]`,
        );
      target?.focus();
    },
    [],
  );

  const submitALo = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!editable || !liveDiagnostics.aLoValidation.valid) return;
      aLoMutation.mutate(liveDiagnostics.aLoValidation.payload);
    },
    [editable, liveDiagnostics.aLoValidation, aLoMutation],
  );

  const submitLoPo = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!editable || !liveDiagnostics.loPoValidation.valid) return;
      loPoMutation.mutate(liveDiagnostics.loPoValidation.payload);
    },
    [editable, liveDiagnostics.loPoValidation, loPoMutation],
  );

  return (
    <section
      className="flex flex-col gap-4 rounded border p-3"
      aria-label="Curriculum Mapping Matrices"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">
          Curriculum mapping matrices (A→LO &amp; LO→PO)
        </h4>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={editable ? 'outline' : 'secondary'}>
            {versionStateLabel}
          </Badge>
          <Badge
            variant={
              hasConflict
                ? 'destructive'
                : totalDirtyCount > 0
                  ? 'secondary'
                  : 'outline'
            }
          >
            {syncStateLabel}
          </Badge>
          {liveDiagnostics.allCellErrors.length > 0 && (
            <Badge variant="destructive">
              INVALID_RANGE ({liveDiagnostics.allCellErrors.length})
            </Badge>
          )}
          {liveDiagnostics.incompatibleVersion && (
            <Badge variant="destructive">INCOMPATIBLE_VERSION</Badge>
          )}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Assessment→LO weights are nonnegative relative values (no sum-to-100
        constraint). Active LO→PO links carry integer weights 1–5 (or 0 for
        unmapped); unmapped LOs are UNMAPPED and unassessed POs are NOT_ASSESSED
        (never numeric zero). Use arrow keys to navigate between matrix cells.
      </p>

      {version.status === 'approved' && (
        <Alert>
          <AlertDescription>
            <strong>Locked / Read-Only:</strong> Approved syllabus versions are
            immutable to preserve historical evidence. Click{' '}
            <strong>Create revision</strong> above to start a new editable draft
            version.
          </AlertDescription>
        </Alert>
      )}

      {!canDraft && version.status === 'draft' && (
        <Alert>
          <AlertDescription>
            <strong>Read-Only:</strong> You do not have drafting permission to
            edit mapping matrices for this offering.
          </AlertDescription>
        </Alert>
      )}

      {liveDiagnostics.incompatibleVersion &&
        liveDiagnostics.incompatibleVersionMessage && (
          <div
            role="alert"
            className="rounded border border-destructive p-3 text-sm"
          >
            <p className="font-medium">INCOMPATIBLE_VERSION</p>
            <p>{liveDiagnostics.incompatibleVersionMessage}</p>
          </div>
        )}

      {hasConflict && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded border border-destructive p-3 text-sm"
        >
          <p className="font-medium">Version conflict (409)</p>
          <p>
            Another user saved a newer mapping revision on the server. Your
            unsaved draft edits have been preserved below. Refresh server
            mappings to load the latest revision before re-applying your
            changes.
          </p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleRefreshAfterConflict}
            >
              Refresh server mappings
            </Button>
          </div>
        </div>
      )}

      {liveDiagnostics.allCellErrors.length > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded border border-destructive p-3 text-sm"
        >
          <p className="font-medium">
            Mapping validation errors ({liveDiagnostics.allCellErrors.length})
          </p>
          <ul className="list-disc pl-5">
            {liveDiagnostics.allCellErrors.map((err) => (
              <li key={`${err.matrix}-${err.cellKey}`}>{err.message}</li>
            ))}
          </ul>
        </div>
      )}

      {validationQuery.isPending && (
        <p role="status">Validating mapping matrices…</p>
      )}
      {validationQuery.isError && (
        <p role="alert">{errorMessage(validationQuery.error)}</p>
      )}
      {aLoMutation.isError && !isVersionConflictError(aLoMutation.error) && (
        <p role="alert">{errorMessage(aLoMutation.error)}</p>
      )}
      {loPoMutation.isError && !isVersionConflictError(loPoMutation.error) && (
        <p role="alert">{errorMessage(loPoMutation.error)}</p>
      )}

      <ALoMatrixSection
        version={version}
        editable={editable}
        aLoDraft={aLoDraft}
        dirtyALoCount={dirtyALoCount}
        loDiagMap={loDiagMap}
        liveDiagnostics={liveDiagnostics}
        isSaving={aLoMutation.isPending}
        onUpdateCell={updateALoCell}
        onDiscard={discardALoDraft}
        onSubmit={submitALo}
        onKeyDown={handleMatrixKeyDown}
      />

      <LoPoMatrixSection
        version={version}
        programOutcomes={programOutcomes}
        editable={editable}
        loPoDraft={loPoDraft}
        dirtyLoPoCount={dirtyLoPoCount}
        loDiagMap={loDiagMap}
        poDiagMap={poDiagMap}
        liveDiagnostics={liveDiagnostics}
        isSaving={loPoMutation.isPending}
        onUpdateCell={updateLoPoCell}
        onDiscard={discardLoPoDraft}
        onSubmit={submitLoPo}
        onKeyDown={handleMatrixKeyDown}
      />

      <TraceabilitySummarySection
        liveDiagnostics={liveDiagnostics}
        report={report}
      />
    </section>
  );
}
