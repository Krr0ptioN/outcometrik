'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { errorMessage } from '@outcometrik/access';
import { Button, NativeSelect } from '@outcometrik/ui';
import { changeSyllabus, getSyllabi, type Syllabus } from './api';
import { CoursePOContributionSection } from './course-po-contribution';
import { AssessmentForm, OutcomeForm } from './syllabus-forms';
import { SyllabusMappingStudio } from './syllabus-mapping-studio';

export function SyllabusWorkspace({
  offering,
  programId,
  canDraft,
  canApprove,
}: {
  offering: string;
  programId?: string;
  canDraft: boolean;
  canApprove: boolean;
}) {
  const queryClient = useQueryClient();
  const key = useMemo(() => ['academic', 'syllabi', offering], [offering]);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getSyllabi(offering, signal),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: ({
      path,
      body,
      method,
    }: {
      path: string;
      body?: object;
      method?: string;
    }) => changeSyllabus(path, body, method),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const versions = useMemo(() => query.data ?? [], [query.data]);
  const version: Syllabus | undefined =
    versions.find((item) => item.id === selected) ??
    versions.find((item) => item.status === 'draft') ??
    versions.find((item) => item.status === 'approved') ??
    versions.at(-1);

  const run = useCallback(
    (path: string, body?: object, method?: string) =>
      mutation.mutate({ path, body, method }),
    [mutation],
  );

  const invalidateSyllabi = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: key });
  }, [queryClient, key]);

  return (
    <section
      className="mt-5 flex flex-col gap-4 border-t pt-4"
      aria-label="Syllabus"
    >
      <h3 className="font-semibold">Syllabus</h3>
      {query.isPending && <p role="status">Loading syllabus versions…</p>}
      {query.isError && <p role="alert">{errorMessage(query.error)}</p>}
      {mutation.isError && <p role="alert">{errorMessage(mutation.error)}</p>}
      {mutation.isPending && <p role="status">Saving changes…</p>}
      {query.isSuccess && versions.length === 0 && (
        <p>No syllabus versions yet.</p>
      )}
      {query.isSuccess &&
        canDraft &&
        !versions.some(
          (item) => item.status === 'draft' || item.status === 'approved',
        ) && (
          <div>
            <Button
              disabled={mutation.isPending}
              onClick={() => run('', { offering })}
            >
              Create draft
            </Button>
          </div>
        )}
      {version && (
        <>
          <label className="block">
            Version{' '}
            <NativeSelect
              value={version.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {versions.map((item) => (
                <option key={item.id} value={item.id}>
                  Version {item.version} · {item.status}
                </option>
              ))}
            </NativeSelect>
          </label>
          <p className="text-sm">
            {version.status === 'approved'
              ? `Approved ${version.approved_at ? new Date(version.approved_at).toLocaleString() : ''}`
              : version.status === 'draft'
                ? 'Draft — changes are editable until approval.'
                : 'Retired — preserved for history.'}{' '}
            {version.po_set_version !== null &&
              `PO set version ${version.po_set_version}.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {canDraft && version.status === 'draft' && (
              <Button
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => run(`${version.id}/bind-active-po-set/`)}
              >
                Bind active outcome set
              </Button>
            )}
            {canApprove && version.status === 'draft' && (
              <Button
                disabled={mutation.isPending}
                onClick={() => run(`${version.id}/approve/`)}
              >
                Approve syllabus
              </Button>
            )}
            {canDraft &&
              version.status === 'approved' &&
              !versions.some((item) => item.status === 'draft') && (
                <Button
                  disabled={mutation.isPending}
                  onClick={() => {
                    setSelected(null);
                    run(`${version.id}/revise/`);
                  }}
                >
                  Create revision
                </Button>
              )}
            {canDraft &&
              version.status === 'draft' &&
              version.learning_outcomes.length === 0 &&
              version.assessments.length === 0 &&
              (version.po_contributions?.length ?? 0) === 0 &&
              (version.assessment_lo_mappings?.length ?? 0) === 0 &&
              (version.lo_po_mappings?.length ?? 0) === 0 && (
                <Button
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => run(`${version.id}/retire/`)}
                >
                  Retire empty draft
                </Button>
              )}
          </div>
          <section className="flex flex-col gap-3">
            <h4 className="font-medium">Learning outcomes</h4>
            {version.learning_outcomes.length === 0 && (
              <p>No learning outcomes yet.</p>
            )}
            {version.learning_outcomes.map((item) =>
              canDraft && version.status === 'draft' ? (
                <OutcomeForm
                  key={item.id}
                  value={item}
                  pending={mutation.isPending}
                  save={(data) =>
                    run(
                      `${version.id}/learning-outcomes/${item.id}/`,
                      data,
                      'PATCH',
                    )
                  }
                />
              ) : (
                <p key={item.id}>
                  {item.order}. {item.code}: {item.description}
                </p>
              ),
            )}
            {canDraft && version.status === 'draft' && (
              <OutcomeForm
                key={`${version.id}-new-outcome`}
                pending={mutation.isPending}
                save={(data) => run(`${version.id}/learning-outcomes/`, data)}
              />
            )}
          </section>
          <section className="flex flex-col gap-3">
            <h4 className="font-medium">Assessments</h4>
            {version.assessments.length === 0 && <p>No assessments yet.</p>}
            {version.assessments.map((item) =>
              canDraft && version.status === 'draft' ? (
                <AssessmentForm
                  key={item.id}
                  value={item}
                  pending={mutation.isPending}
                  save={(data) =>
                    run(`${version.id}/assessments/${item.id}/`, data, 'PATCH')
                  }
                />
              ) : (
                <p key={item.id}>
                  {item.order}. {item.code} · {item.kind} · {item.max_points}{' '}
                  points · {item.is_required ? 'required' : 'optional'} ·{' '}
                  {item.is_active ? 'active' : 'inactive'}
                </p>
              ),
            )}
            {canDraft && version.status === 'draft' && (
              <AssessmentForm
                key={`${version.id}-new-assessment`}
                pending={mutation.isPending}
                save={(data) => run(`${version.id}/assessments/`, data)}
              />
            )}
          </section>

          <CoursePOContributionSection
            syllabus={version}
            programId={programId}
            canApprove={canApprove}
            onChanged={invalidateSyllabi}
          />
          <SyllabusMappingStudio
            version={version}
            canDraft={canDraft}
            programId={programId}
            onSaved={invalidateSyllabi}
          />
        </>
      )}
    </section>
  );
}
