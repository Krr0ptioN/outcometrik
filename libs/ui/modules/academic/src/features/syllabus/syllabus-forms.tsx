'use client';

import type { FormEvent } from 'react';
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  NativeSelect,
} from '@outcometrik/ui';
import type { Assessment, Outcome } from './api';

export function OutcomeForm({
  value,
  save,
  pending,
}: {
  value?: Outcome;
  save: (data: object) => void;
  pending: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save({
      code: data.get('code'),
      description: data.get('description'),
      order: Number(data.get('order')),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded border p-3">
      <h5 className="font-medium">
        {value ? `Edit ${value.code}` : 'Add learning outcome'}
      </h5>
      <FieldGroup>
        <Field>
          <FieldLabel>
            Code
            <Input
              name="code"
              required
              maxLength={32}
              defaultValue={value?.code}
            />
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel>
            Description
            <Input
              name="description"
              required
              defaultValue={value?.description}
            />
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel>
            Order
            <Input
              name="order"
              type="number"
              min="0"
              required
              defaultValue={value?.order}
            />
          </FieldLabel>
        </Field>
      </FieldGroup>
      <Button type="submit" disabled={pending}>
        {value ? 'Save outcome' : 'Add outcome'}
      </Button>
    </form>
  );
}

const ASSESSMENT_KINDS = [
  'exam',
  'homework',
  'project',
  'quiz',
  'lab',
  'other',
] as const;

export function AssessmentForm({
  value,
  save,
  pending,
}: {
  value?: Assessment;
  save: (data: object) => void;
  pending: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save({
      code: data.get('code'),
      kind: data.get('kind'),
      order: Number(data.get('order')),
      max_points: data.get('max_points'),
      is_required: data.has('is_required'),
      is_active: data.has('is_active'),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded border p-3">
      <h5 className="font-medium">
        {value ? `Edit ${value.code}` : 'Add assessment'}
      </h5>
      <FieldGroup>
        <Field>
          <FieldLabel>
            Code
            <Input
              name="code"
              required
              maxLength={32}
              defaultValue={value?.code}
            />
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel>
            Kind
            <NativeSelect name="kind" defaultValue={value?.kind ?? 'exam'}>
              {ASSESSMENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kind}
                </option>
              ))}
            </NativeSelect>
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel>
            Order
            <Input
              name="order"
              type="number"
              min="0"
              required
              defaultValue={value?.order}
            />
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel>
            Maximum points
            <Input
              name="max_points"
              type="number"
              min="0.01"
              step="0.01"
              required
              defaultValue={value?.max_points}
            />
          </FieldLabel>
        </Field>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="is_required"
            defaultChecked={value?.is_required ?? true}
          />{' '}
          Required
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="is_active"
            defaultChecked={value?.is_active ?? true}
          />{' '}
          Active
        </label>
      </FieldGroup>
      <Button type="submit" disabled={pending}>
        {value ? 'Save assessment' : 'Add assessment'}
      </Button>
    </form>
  );
}
