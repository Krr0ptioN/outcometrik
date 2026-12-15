'use client';

import { memo, type FormEvent, type KeyboardEvent } from 'react';
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@outcometrik/ui';
import type { Syllabus, SyllabusMappingValidation } from './api';
import {
  formatWeightNumber,
  type LiveLODiagnostic,
  type LiveMappingDiagnostics,
  type LivePODiagnostic,
} from './syllabus-validation';

export interface ALoMatrixSectionProps {
  version: Syllabus;
  editable: boolean;
  aLoDraft: Record<string, string>;
  dirtyALoCount: number;
  loDiagMap: Map<string, LiveLODiagnostic>;
  liveDiagnostics: LiveMappingDiagnostics;
  isSaving: boolean;
  onUpdateCell: (cellKey: string, value: string) => void;
  onDiscard: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onKeyDown: (
    event: KeyboardEvent<HTMLInputElement>,
    prefix: 'alo' | 'lopo',
    rowIndex: number,
    colIndex: number,
    rowCount: number,
    colCount: number,
  ) => void;
}

export const ALoMatrixSection = memo(function ALoMatrixSection({
  version,
  editable,
  aLoDraft,
  dirtyALoCount,
  loDiagMap,
  liveDiagnostics,
  isSaving,
  onUpdateCell,
  onDiscard,
  onSubmit,
  onKeyDown,
}: ALoMatrixSectionProps) {
  if (
    version.assessments.length === 0 ||
    version.learning_outcomes.length === 0
  ) {
    return (
      <p className="text-sm text-muted-foreground">
        Add at least one learning outcome and one assessment to configure the
        A→LO matrix.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-medium">
          1. Assessment → Learning Outcome (A→LO) relative weights
        </h5>
        {dirtyALoCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              Unsaved A→LO changes ({dirtyALoCount} cells)
            </Badge>
            {editable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDiscard}
                disabled={isSaving}
              >
                Discard unsaved changes
              </Button>
            )}
          </div>
        )}
      </div>
      <Table>
        <TableCaption>
          Assessment to Learning Outcome (A→LO) relative weight matrix
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Assessment</TableHead>
            {version.learning_outcomes.map((lo) => {
              const diag = loDiagMap.get(lo.id);
              return (
                <TableHead key={lo.id} scope="col">
                  <div className="flex flex-col gap-1">
                    <span>{lo.code}</span>
                    {diag && (
                      <div className="flex flex-wrap gap-1">
                        <Badge
                          variant={
                            diag.status === 'MAPPED' ? 'outline' : 'secondary'
                          }
                        >
                          {diag.status === 'MAPPED'
                            ? `MAPPED (Σ=${formatWeightNumber(diag.totalAssessmentWeight)})`
                            : 'UNMAPPED'}
                        </Badge>
                        {diag.isOrphan && (
                          <Badge variant="secondary">ORPHAN</Badge>
                        )}
                      </div>
                    )}
                  </div>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {version.assessments.map((assessment, rowIndex) => (
            <TableRow key={assessment.id}>
              <th
                scope="row"
                className="p-2 text-left align-middle font-medium whitespace-nowrap"
              >
                {assessment.code}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  ({assessment.max_points} pts
                  {assessment.is_active ? '' : ', inactive'})
                </span>
              </th>
              {version.learning_outcomes.map((lo, colIndex) => {
                const cellKey = `${assessment.id}:${lo.id}`;
                const value = aLoDraft[cellKey] ?? '';
                const cellError =
                  liveDiagnostics.aLoValidation.errorByCell[cellKey];
                const errorId = `alo-err-${version.id}-${assessment.id}-${lo.id}`;
                return (
                  <TableCell key={lo.id}>
                    {editable ? (
                      <div>
                        <Input
                          aria-label={`Assessment ${assessment.code} to ${lo.code} relative weight`}
                          aria-invalid={cellError ? 'true' : undefined}
                          aria-describedby={cellError ? errorId : undefined}
                          data-matrix-cell={`alo-${rowIndex}-${colIndex}`}
                          name={`alo_${assessment.id}_${lo.id}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="0"
                          value={value}
                          onChange={(event) =>
                            onUpdateCell(cellKey, event.target.value)
                          }
                          onKeyDown={(event) =>
                            onKeyDown(
                              event,
                              'alo',
                              rowIndex,
                              colIndex,
                              version.assessments.length,
                              version.learning_outcomes.length,
                            )
                          }
                          className="w-24"
                        />
                        {cellError && (
                          <p
                            id={errorId}
                            className="mt-1 text-xs text-destructive"
                          >
                            {cellError.message}
                          </p>
                        )}
                      </div>
                    ) : (
                      <span>
                        {value.trim() !== '' && Number(value) > 0 ? value : '—'}
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editable && (
        <div>
          <Button
            type="submit"
            disabled={isSaving || !liveDiagnostics.aLoValidation.valid}
          >
            {isSaving ? 'Saving…' : 'Save A→LO matrix'}
          </Button>
        </div>
      )}
    </form>
  );
});

export interface LoPoMatrixSectionProps {
  version: Syllabus;
  programOutcomes: ReadonlyArray<{ id: string; code: string }>;
  editable: boolean;
  loPoDraft: Record<string, string>;
  dirtyLoPoCount: number;
  loDiagMap: Map<string, LiveLODiagnostic>;
  poDiagMap: Map<string, LivePODiagnostic>;
  liveDiagnostics: LiveMappingDiagnostics;
  isSaving: boolean;
  onUpdateCell: (cellKey: string, value: string) => void;
  onDiscard: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onKeyDown: (
    event: KeyboardEvent<HTMLInputElement>,
    prefix: 'alo' | 'lopo',
    rowIndex: number,
    colIndex: number,
    rowCount: number,
    colCount: number,
  ) => void;
}

export const LoPoMatrixSection = memo(function LoPoMatrixSection({
  version,
  programOutcomes,
  editable,
  loPoDraft,
  dirtyLoPoCount,
  loDiagMap,
  poDiagMap,
  liveDiagnostics,
  isSaving,
  onUpdateCell,
  onDiscard,
  onSubmit,
  onKeyDown,
}: LoPoMatrixSectionProps) {
  if (version.learning_outcomes.length === 0 || programOutcomes.length === 0) {
    return null;
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3 border-t pt-3"
      noValidate
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-medium">
          2. Learning Outcome → Program Outcome (LO→PO) integer weights (1–5)
        </h5>
        {dirtyLoPoCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              Unsaved LO→PO changes ({dirtyLoPoCount} cells)
            </Badge>
            {editable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDiscard}
                disabled={isSaving}
              >
                Discard unsaved changes
              </Button>
            )}
          </div>
        )}
      </div>
      <Table>
        <TableCaption>
          Learning Outcome to Program Outcome (LO→PO) integer weight matrix (1
          to 5, or 0 for unmapped)
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Learning Outcome</TableHead>
            {programOutcomes.map((po) => {
              const diag = poDiagMap.get(po.id);
              return (
                <TableHead key={po.id} scope="col">
                  <div className="flex flex-col gap-1">
                    <span>{po.code}</span>
                    {diag && (
                      <Badge
                        variant={
                          diag.status === 'ASSESSED'
                            ? 'outline'
                            : diag.status === 'UNREACHABLE'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {diag.status === 'ASSESSED'
                          ? `ASSESSED (Σ=${diag.totalLoWeight})`
                          : diag.status}
                      </Badge>
                    )}
                  </div>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {version.learning_outcomes.map((lo, rowIndex) => {
            const loDiag = loDiagMap.get(lo.id);
            return (
              <TableRow key={lo.id}>
                <th
                  scope="row"
                  className="p-2 text-left align-middle font-medium whitespace-nowrap"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    <span>{lo.code}</span>
                    {loDiag?.isOrphan && (
                      <Badge variant="secondary">ORPHAN</Badge>
                    )}
                  </div>
                </th>
                {programOutcomes.map((po, colIndex) => {
                  const cellKey = `${lo.id}:${po.id}`;
                  const value = loPoDraft[cellKey] ?? '';
                  const cellError =
                    liveDiagnostics.loPoValidation.errorByCell[cellKey];
                  const errorId = `lopo-err-${version.id}-${lo.id}-${po.id}`;
                  return (
                    <TableCell key={po.id}>
                      {editable ? (
                        <div>
                          <Input
                            aria-label={`${lo.code} to ${po.code} integer weight (1 to 5, or 0 for unmapped)`}
                            aria-invalid={cellError ? 'true' : undefined}
                            aria-describedby={cellError ? errorId : undefined}
                            data-matrix-cell={`lopo-${rowIndex}-${colIndex}`}
                            name={`lopo_${lo.id}_${po.id}`}
                            type="text"
                            inputMode="numeric"
                            placeholder="0"
                            value={value}
                            onChange={(event) =>
                              onUpdateCell(cellKey, event.target.value)
                            }
                            onKeyDown={(event) =>
                              onKeyDown(
                                event,
                                'lopo',
                                rowIndex,
                                colIndex,
                                version.learning_outcomes.length,
                                programOutcomes.length,
                              )
                            }
                            className="w-20"
                          />
                          {cellError && (
                            <p
                              id={errorId}
                              className="mt-1 text-xs text-destructive"
                            >
                              {cellError.message}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span>
                          {value.trim() !== '' && Number(value) >= 1
                            ? value
                            : '—'}
                        </span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {editable && (
        <div>
          <Button
            type="submit"
            disabled={isSaving || !liveDiagnostics.loPoValidation.valid}
          >
            {isSaving ? 'Saving…' : 'Save LO→PO matrix'}
          </Button>
        </div>
      )}
    </form>
  );
});

export const TraceabilitySummarySection = memo(
  function TraceabilitySummarySection({
    liveDiagnostics,
    report,
  }: {
    liveDiagnostics: LiveMappingDiagnostics;
    report: SyllabusMappingValidation | undefined;
  }) {
    return (
      <>
        {liveDiagnostics.traceabilityRows.length > 0 && (
          <div
            className="flex flex-col gap-2 border-t pt-3"
            aria-label="Equivalent traceability summary table"
          >
            <h5 className="text-sm font-medium">
              3. Equivalent Assessment → LO → PO traceability summary
            </h5>
            <Table>
              <TableCaption>
                Equivalent textual summary of active Assessment to Learning
                Outcome to Program Outcome traceability paths
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Learning Outcome</TableHead>
                  <TableHead scope="col">A→LO Relative Shares</TableHead>
                  <TableHead scope="col">LO→PO Weights</TableHead>
                  <TableHead scope="col">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {liveDiagnostics.traceabilityRows.map((row) => (
                  <TableRow key={row.loId}>
                    <th
                      scope="row"
                      className="p-2 text-left align-middle font-medium whitespace-nowrap"
                    >
                      {row.loCode}
                    </th>
                    <TableCell>
                      {row.assessmentShares.length > 0
                        ? row.assessmentShares
                            .map((share) => share.shareLabel)
                            .join(' + ')
                        : 'None (UNMAPPED)'}
                    </TableCell>
                    <TableCell>
                      {row.poLinks.length > 0
                        ? row.poLinks
                            .map((link) => link.poShareLabel)
                            .join(', ')
                        : 'None (NOT_ASSESSED)'}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge
                          variant={
                            row.loStatus === 'MAPPED' ? 'outline' : 'secondary'
                          }
                        >
                          {row.loStatus === 'MAPPED'
                            ? `MAPPED (Σ=${formatWeightNumber(row.totalAssessmentWeight)})`
                            : 'UNMAPPED'}
                        </Badge>
                        {row.isOrphan && (
                          <Badge variant="secondary">ORPHAN</Badge>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <div
          className="flex flex-col gap-2 border-t pt-3 text-sm"
          aria-label="Mapping diagnostics"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Live draft diagnostics:</span>
            {liveDiagnostics.unmappedLOs.length > 0 && (
              <Badge variant="secondary">
                UNMAPPED: {liveDiagnostics.unmappedLOs.join(', ')}
              </Badge>
            )}
            {liveDiagnostics.orphanedLOs.length > 0 && (
              <Badge variant="secondary">
                ORPHAN: {liveDiagnostics.orphanedLOs.join(', ')}
              </Badge>
            )}
            {liveDiagnostics.unreachablePOs.length > 0 && (
              <Badge variant="destructive">
                UNREACHABLE: {liveDiagnostics.unreachablePOs.join(', ')}
              </Badge>
            )}
            {liveDiagnostics.unassessedPOs.length > 0 && (
              <Badge variant="secondary">
                NOT_ASSESSED: {liveDiagnostics.unassessedPOs.join(', ')}
              </Badge>
            )}
            {liveDiagnostics.unmappedLOs.length === 0 &&
              liveDiagnostics.orphanedLOs.length === 0 &&
              liveDiagnostics.unreachablePOs.length === 0 &&
              !liveDiagnostics.incompatibleVersion &&
              liveDiagnostics.allCellErrors.length === 0 && (
                <Badge variant="outline">Draft paths valid</Badge>
              )}
          </div>

          {report && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  Server pre-approval readiness:
                </span>
                <Badge
                  variant={
                    report.is_valid_for_approval ? 'outline' : 'secondary'
                  }
                >
                  {report.is_valid_for_approval
                    ? 'Ready for approval'
                    : 'Issues detected'}
                </Badge>
              </div>
              {report.errors.length > 0 && (
                <ul className="list-disc pl-5 text-sm" role="alert">
                  {report.errors.map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </>
    );
  },
);
