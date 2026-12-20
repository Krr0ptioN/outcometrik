'use client';

import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  UsersIcon,
} from 'lucide-react';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Field,
  FieldLabel,
  Input,
  NativeSelect,
  NativeSelectOption,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@outcometrik/ui';
import type { Dashboard } from './api';
import { StatusDot } from './status-dot';

interface UsersPanelProps {
  data: Dashboard;
  search: string;
  roleFilter: string;
  page: number;
  busy: boolean;
  onSearch: (value: string) => void;
  onRoleFilter: (slug: string) => void;
  onPage: (page: number) => void;
  onCreate: () => void;
  onManage: (id: number) => void;
  onResetPassword: (id: number) => void;
}

export function UsersPanel({
  data,
  search,
  roleFilter,
  page,
  busy,
  onSearch,
  onRoleFilter,
  onPage,
  onCreate,
  onManage,
  onResetPassword,
}: UsersPanelProps) {
  const roleName = data.roles.find((item) => item.slug === roleFilter)?.name;
  const heading = roleName ? `${roleName}s` : 'Users';
  return (
    <Card aria-labelledby="users-title" aria-busy={busy}>
      <CardHeader className="gap-4 sm:flex sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <CardTitle>
            <h2 id="users-title">
              {heading} <Badge variant="secondary">{data.total}</Badge>
            </h2>
          </CardTitle>
          <CardDescription>
            {roleName
              ? `Search ${roleName.toLowerCase()} accounts and manage their scoped access.`
              : 'Search people and manage their scoped access.'}
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-3">
          <Field className="sm:max-w-64">
            <FieldLabel htmlFor="users-search" className="sr-only">
              Search by name, email, or username
            </FieldLabel>
            <Input
              id="users-search"
              placeholder="Search people…"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </Field>
          <Field className="w-52">
            <FieldLabel htmlFor="users-role-filter" className="sr-only">
              Filter by role
            </FieldLabel>
            <NativeSelect
              id="users-role-filter"
              value={roleFilter}
              onChange={(event) => onRoleFilter(event.target.value)}
            >
              <NativeSelectOption value="">All roles</NativeSelectOption>
              {data.roles.map((role) => (
                <NativeSelectOption key={role.slug} value={role.slug}>
                  {role.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
      </CardHeader>
      <CardContent>
        {data.users.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersIcon />
              </EmptyMedia>
              <EmptyTitle>
                {search || roleFilter ? 'No matching people' : 'No users yet'}
              </EmptyTitle>
              <EmptyDescription>
                {search || roleFilter
                  ? 'Change the search or role filter and try again.'
                  : 'Create an account to start assigning scoped access.'}
              </EmptyDescription>
            </EmptyHeader>
            {!search && !roleFilter && (
              <EmptyContent>
                <Button variant="outline" onClick={onCreate}>
                  Create account
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Person</TableHead>
                <TableHead scope="col">Role and scope</TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar>
                        <AvatarFallback>
                          {(user.first_name || user.username)
                            .slice(0, 1)
                            .toUpperCase()}
                          {user.last_name.slice(0, 1).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex flex-col gap-1">
                        <span className="font-medium">
                          {[user.first_name, user.last_name]
                            .filter(Boolean)
                            .join(' ') || user.username}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {user.email || user.username}
                        </span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-2">
                      {user.roles.map((assignment) => (
                        <div
                          key={assignment.id}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <Badge variant="secondary">
                            {data.roles.find(
                              (role) => role.slug === assignment.role_id,
                            )?.name ?? assignment.role_id}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {
                              data.scopes.find(
                                (scope) => scope.id === assignment.scope_id,
                              )?.label
                            }
                          </span>
                        </div>
                      ))}
                      {user.grants.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {user.grants.length} direct{' '}
                          {user.grants.length === 1 ? 'grant' : 'grants'}
                        </span>
                      )}
                      {user.roles.length === 0 && user.grants.length === 0 && (
                        <span className="text-xs text-muted-foreground">
                          No access assigned
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusDot tone={user.is_active ? 'active' : 'inactive'}>
                      {user.is_active ? 'Active' : 'Inactive'}
                    </StatusDot>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {user.is_active && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onResetPassword(user.id)}
                          aria-label={`Reset password for ${user.username}`}
                        >
                          Reset password
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onManage(user.id)}
                        aria-label={`Manage access for ${user.username}`}
                      >
                        Manage
                        <ArrowUpRightIcon data-icon="inline-end" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {data.total > data.page_size && (
        <CardFooter className="justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || busy}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeftIcon data-icon="inline-start" />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page * data.page_size >= data.total || busy}
            onClick={() => onPage(page + 1)}
          >
            Next
            <ChevronRightIcon data-icon="inline-end" />
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
