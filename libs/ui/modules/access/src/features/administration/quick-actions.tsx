'use client';
import { useState, type ReactNode } from 'react';
import {
  FileUpIcon,
  KeyRoundIcon,
  MoreHorizontalIcon,
  PlusIcon,
  UserPlusIcon,
} from 'lucide-react';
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@outcometrik/ui';
import type { Dashboard } from './api';
import { Modal } from './forms';

export interface OfferingRef {
  id: string;
  label: string;
}
export interface QuickActionHandlers {
  onCreateAccount: () => void;
  onGrant: () => void;
  onImportRoster?: () => void;
  createOfferingHref: string;
}

export function QuickActionBar({
  onCreateAccount,
  onGrant,
  onImportRoster,
  createOfferingHref,
}: QuickActionHandlers) {
  const [open, setOpen] = useState(false);

  function runAction(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div className="flex items-center gap-2">
      <Button size="sm" onClick={onCreateAccount}>
        <UserPlusIcon data-icon="inline-start" />
        Create account
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={open}
          >
            <MoreHorizontalIcon data-icon="inline-start" />
            More actions
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-56 p-1.5">
          <div
            role="group"
            aria-label="More admin actions"
            className="flex flex-col"
          >
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              onClick={() => runAction(onGrant)}
            >
              <KeyRoundIcon data-icon="inline-start" />
              Grant access
            </Button>
            {onImportRoster && (
              <Button
                type="button"
                variant="ghost"
                className="justify-start"
                onClick={() => runAction(onImportRoster)}
              >
                <FileUpIcon data-icon="inline-start" />
                Import roster CSV
              </Button>
            )}
            <Button
              asChild
              variant="ghost"
              className="justify-start"
              onClick={() => setOpen(false)}
            >
              <a href={createOfferingHref}>
                <PlusIcon data-icon="inline-start" />
                Create offering
              </a>
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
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
