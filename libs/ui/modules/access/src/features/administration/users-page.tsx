'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, FileUpIcon, PlusIcon } from 'lucide-react';
import { ApiError } from '@outcometrik/api';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldLabel,
  NativeSelect,
  NativeSelectOption,
  Skeleton,
} from '@outcometrik/ui';
import { SessionMenu } from '../session/components';
import { errorMessage, type Scope } from '../session/api';
import { AdminSession } from './admin-session';
import { getDashboard } from './api';
import { AccessForm, AccountForm, Modal } from './forms';
import { GrantCapabilityDialog } from './grant-dialog';
import { GrantsPanel } from './grants-panel';
import { ImportUsersDialog } from './import-dialog';
import { ResetPasswordDialog } from './reset-password-dialog';
import { UsersPanel } from './users-panel';
import { useDebouncedValue } from './use-debounced-value';

type Dialog =
  | { kind: 'account' | 'grant' | 'import' }
  | { kind: 'manage' | 'reset'; id: number }
  | null;

export function UsersAccessAdmin({
  initialRole = '',
}: {
  initialRole?: string;
}) {
  return (
    <AdminSession>
      {(institutions) => (
        <UsersWorkspace
          key={initialRole}
          institutions={institutions}
          initialRole={initialRole}
        />
      )}
    </AdminSession>
  );
}

function UsersWorkspace({
  institutions,
  initialRole,
}: {
  institutions: Scope[];
  initialRole: string;
}) {
  const client = useQueryClient();
  const [institutionId, setInstitutionId] = useState(institutions[0].id);
  const institution =
    institutions.find((scope) => scope.id === institutionId) ?? institutions[0];
  const [search, setSearch] = useState('');
  const [role, setRole] = useState(initialRole);
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState('');
  const query = useDebouncedValue(search.trim(), 300);
  const dashboard = useQuery({
    queryKey: ['institution-admin', institution.id, query, page, role],
    queryFn: ({ signal }) =>
      getDashboard(institution.id, query, page, signal, role),
    staleTime: 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === institution.id ? previous : undefined,
  });
  const data = dashboard.data;
  const person = (id: number) => data?.users.find((user) => user.id === id);
  async function saved(message: string) {
    setDialog(null);
    setNotice(message);
    await Promise.all(
      [
        'institution-admin',
        'institution-grants',
        'institution-audit',
        'session',
      ].map((key) => client.invalidateQueries({ queryKey: [key] })),
    );
  }
  const managed = dialog?.kind === 'manage' ? person(dialog.id) : undefined;
  const resetting = dialog?.kind === 'reset' ? person(dialog.id) : undefined;
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 p-6 sm:p-8">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button asChild variant="ghost" size="sm">
            <a href="/admin">
              <ArrowLeftIcon data-icon="inline-start" />
              Administration
            </a>
          </Button>
          <SessionMenu />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold">
              Users and access control.
            </h1>
            <p className="text-sm text-muted-foreground">
              Scoped roles, direct capability grants and account tools for{' '}
              {institution.label}.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {institutions.length > 1 && (
              <Field className="w-56">
                <FieldLabel htmlFor="users-institution">Institution</FieldLabel>
                <NativeSelect
                  id="users-institution"
                  value={institution.id}
                  onChange={(e) => {
                    setInstitutionId(e.target.value);
                    setPage(1);
                  }}
                >
                  {institutions.map((scope) => (
                    <NativeSelectOption key={scope.id} value={scope.id}>
                      {scope.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <Button
              variant="outline"
              onClick={() => setDialog({ kind: 'import' })}
            >
              <FileUpIcon data-icon="inline-start" />
              Import users CSV
            </Button>
            <Button onClick={() => setDialog({ kind: 'account' })}>
              <PlusIcon data-icon="inline-start" />
              Create account
            </Button>
          </div>
        </div>
        {notice && (
          <Alert role="status">
            <AlertTitle>Changes saved</AlertTitle>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
      </header>
      {dashboard.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading users…</span>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : dashboard.isError || !data ? (
        <Alert variant="destructive">
          <AlertTitle>
            {dashboard.error instanceof ApiError &&
            dashboard.error.kind === 'forbidden'
              ? 'Administrator access required'
              : 'Unable to load users'}
          </AlertTitle>
          <AlertDescription>
            {errorMessage(dashboard.error)}
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void dashboard.refetch()}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <UsersPanel
          data={data}
          search={search}
          page={page}
          busy={dashboard.isFetching}
          roleFilter={role}
          onSearch={(value) => {
            setSearch(value);
            setPage(1);
          }}
          onRoleFilter={(slug) => {
            setRole(slug);
            setPage(1);
          }}
          onPage={setPage}
          onCreate={() => setDialog({ kind: 'account' })}
          onManage={(id) => setDialog({ kind: 'manage', id })}
          onResetPassword={(id) => setDialog({ kind: 'reset', id })}
        />
      )}
      <GrantsPanel
        institution={institution}
        onGrant={() => setDialog({ kind: 'grant' })}
      />
      {data && dialog?.kind === 'account' && (
        <Modal title="Create account" onClose={() => setDialog(null)}>
          <AccountForm
            data={data}
            onSaved={(created) =>
              void saved(`Account ${created.username} created.`)
            }
          />
        </Modal>
      )}
      {data && dialog?.kind === 'grant' && (
        <GrantCapabilityDialog
          data={data}
          onClose={() => setDialog(null)}
          onSaved={() => void saved('Direct capability granted.')}
        />
      )}
      {data && dialog?.kind === 'import' && (
        <ImportUsersDialog
          data={data}
          onClose={() => setDialog(null)}
          onImported={() => {
            setNotice('Users imported.');
            void Promise.all(
              ['institution-admin', 'institution-audit'].map((key) =>
                client.invalidateQueries({ queryKey: [key] }),
              ),
            );
          }}
        />
      )}
      {data && managed && (
        <Modal
          title={`Manage access for ${managed.username}`}
          onClose={() => setDialog(null)}
        >
          <AccessForm
            data={data}
            person={managed}
            onSaved={() => void saved('Access updated.')}
            onCancel={() => setDialog(null)}
          />
        </Modal>
      )}
      {resetting && (
        <ResetPasswordDialog
          person={resetting}
          institutionId={institution.id}
          onClose={() => setDialog(null)}
          onReset={() => {
            setNotice(`Password reset for ${resetting.username}.`);
            void client.invalidateQueries({ queryKey: ['institution-audit'] });
          }}
        />
      )}
    </main>
  );
}
