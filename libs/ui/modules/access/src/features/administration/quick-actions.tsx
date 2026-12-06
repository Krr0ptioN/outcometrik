'use client';
import { useState, type ReactNode } from 'react';
import { FileUpIcon, KeyRoundIcon, PlusIcon } from 'lucide-react';
import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Field,
  FieldLabel,
  NativeSelect,
  NativeSelectOption,
} from '@outcometrik/ui';
import type { Dashboard } from './api';
import { AccessForm, Modal } from './forms';

export interface OfferingRef {
  id: string;
  label: string;
}
export interface QuickActionHandlers {
  onGrant: () => void;
  onImportRoster?: () => void;
  createOfferingHref: string;
}

export function QuickActionBar({
  onGrant,
  onImportRoster,
  createOfferingHref,
}: QuickActionHandlers) {
  return (
    <nav
      aria-label="Quick actions"
      className="flex flex-wrap items-center gap-3"
    >
      <Button onClick={onGrant}>
        <KeyRoundIcon data-icon="inline-start" />
        Grant direct capability
      </Button>
      {onImportRoster && (
        <Button variant="outline" onClick={onImportRoster}>
          <FileUpIcon data-icon="inline-start" />
          Import roster CSV
        </Button>
      )}
      <Button asChild variant="outline">
        <a href={createOfferingHref}>
          <PlusIcon data-icon="inline-start" />
          Create offering
        </a>
      </Button>
    </nav>
  );
}

export function GrantCapabilityDialog({
  data,
  onSaved,
  onClose,
}: {
  data: Dashboard;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [personId, setPersonId] = useState(data.users[0]?.id);
  const person = data.users.find((user) => user.id === personId);
  return (
    <Modal title="Grant direct capability" onClose={onClose}>
      {person ? (
        <div className="flex flex-col gap-6">
          <Field>
            <FieldLabel htmlFor="grant-person">Person</FieldLabel>
            <NativeSelect
              id="grant-person"
              value={person.id}
              onChange={(e) => setPersonId(Number(e.target.value))}
            >
              {data.users.map((user) => (
                <NativeSelectOption key={user.id} value={user.id}>
                  {user.username}
                  {user.email && ` · ${user.email}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <AccessForm
            key={person.id}
            data={data}
            person={person}
            initialKind="capability"
            onSaved={onSaved}
          />
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No people to grant access to</EmptyTitle>
            <EmptyDescription>
              Create an account in People & access first.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </Modal>
  );
}

export function RosterImportDialog({
  data,
  renderImport,
  onClose,
}: {
  data: Dashboard;
  renderImport: (offering: OfferingRef) => ReactNode;
  onClose: () => void;
}) {
  const offerings = data.scopes.filter((scope) => scope.kind === 'offering');
  const [offeringId, setOfferingId] = useState(offerings[0]?.id ?? '');
  const offering = offerings.find((scope) => scope.id === offeringId);
  return (
    <Modal title="Import roster CSV" onClose={onClose} wide>
      {offering ? (
        <div className="flex flex-col gap-6">
          <Field>
            <FieldLabel htmlFor="roster-offering">Course offering</FieldLabel>
            <NativeSelect
              id="roster-offering"
              value={offering.id}
              onChange={(e) => setOfferingId(e.target.value)}
            >
              {offerings.map((scope) => (
                <NativeSelectOption key={scope.id} value={scope.id}>
                  {scope.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {renderImport({ id: offering.id, label: offering.label })}
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No course offerings yet</EmptyTitle>
            <EmptyDescription>
              Create an offering first, then import its roster.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </Modal>
  );
}
