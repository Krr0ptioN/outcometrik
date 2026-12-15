'use client';

import {
  Badge,
  Field,
  FieldLabel,
  LayerCard,
  LayerCardPanel,
  NativeSelect,
  NativeSelectOption,
} from '@outcometrik/ui';
import type { InstructorOffering } from '../workspace/api';
import type { ApprovedAssessment, GradeBatch } from './api';

/**
 * Compact Coursewell-style top context tray unifying Offering, Assessment columns,
 * and active Grade Batch release state on a single horizontal strip.
 */
export function GradebookFiltersCard({
  offerings,
  offeringId,
  selectedOfferingData,
  assessments,
  assessmentChoice,
  batches,
  selectedBatch,
  boardPending,
  writesPending,
  onSelectOffering,
  onSelectAssessment,
  onSelectBatch,
}: {
  offerings: InstructorOffering[];
  offeringId: string;
  selectedOfferingData?: InstructorOffering;
  assessments: ApprovedAssessment[];
  assessmentChoice: string;
  batches: GradeBatch[];
  selectedBatch: GradeBatch | undefined;
  boardPending: boolean;
  writesPending: boolean;
  onSelectOffering: (offeringId: string) => void;
  onSelectAssessment: (assessmentChoice: string) => void;
  onSelectBatch: (batchId: string) => void;
}) {
  return (
    <LayerCard size="sm">
      <LayerCardPanel className="grid gap-3 md:grid-cols-12 md:items-end">
        <Field className="md:col-span-5">
          <FieldLabel htmlFor="gradebook-offering" className="text-xs">
            Course offering
          </FieldLabel>
          <NativeSelect
            id="gradebook-offering"
            value={offeringId}
            onChange={(event) => onSelectOffering(event.target.value)}
            disabled={writesPending}
            className="h-9 text-xs"
          >
            {offerings.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {item.label} · {item.course} ({item.term})
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>

        <Field className="md:col-span-4">
          <FieldLabel htmlFor="gradebook-assessment" className="text-xs">
            Assessment view
          </FieldLabel>
          <NativeSelect
            id="gradebook-assessment"
            value={assessmentChoice}
            onChange={(event) => onSelectAssessment(event.target.value)}
            disabled={!assessments.length || boardPending || writesPending}
            className="h-9 text-xs"
          >
            {assessments.length > 0 ? (
              <>
                <NativeSelectOption value="__all__">
                  All assessments ({assessments.length})
                </NativeSelectOption>
                {assessments.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.title} ({item.points_possible} pts)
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

        <Field className="md:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="gradebook-quick-batch" className="text-xs">
              Active batch
            </FieldLabel>
            {selectedBatch && (
              <Badge
                variant={selectedBatch.released_at ? 'success' : 'warning'}
                className="h-4 px-1.5 text-[10px]"
              >
                {selectedBatch.released_at ? 'Released' : 'Draft'}
              </Badge>
            )}
          </div>
          <NativeSelect
            id="gradebook-quick-batch"
            value={selectedBatch?.id ?? ''}
            onChange={(event) => onSelectBatch(event.target.value)}
            disabled={!batches.length || boardPending || writesPending}
            className="h-9 text-xs"
          >
            {batches.length > 0 ? (
              batches.map((batch) => (
                <NativeSelectOption key={batch.id} value={batch.id}>
                  {batch.name}
                  {batch.released_at ? ' (Released)' : ' (Draft)'}
                </NativeSelectOption>
              ))
            ) : (
              <NativeSelectOption value="">No batch yet</NativeSelectOption>
            )}
          </NativeSelect>
        </Field>
      </LayerCardPanel>

      {selectedOfferingData && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-xs text-muted-foreground">
          <span>
            {selectedOfferingData.course} · {selectedOfferingData.program} ·{' '}
            {selectedOfferingData.term}
          </span>
          {selectedOfferingData.input_revision !== undefined && (
            <span className="tabular-mono">
              Revision v{selectedOfferingData.input_revision}
            </span>
          )}
        </div>
      )}
    </LayerCard>
  );
}
