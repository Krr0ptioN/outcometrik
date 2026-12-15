'use client';

import { useQuery } from '@tanstack/react-query';
import { HistoryIcon } from 'lucide-react';
import { errorMessage } from '@outcometrik/access';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Skeleton,
} from '@outcometrik/ui';
import { getGradeHistory } from './api';
import { stateLabel } from './gradebook-math';

function GradeHistoryTimeline({ gradeId }: { gradeId: string }) {
  const history = useQuery({
    queryKey: ['academic', 'grade-history', gradeId],
    queryFn: ({ signal }) => getGradeHistory(gradeId, signal),
  });

  const entries = Array.isArray(history.data) ? history.data : [];

  return (
    <div className="mt-4 flex-1 space-y-3 overflow-y-auto pr-1">
      {history.isPending && (
        <div className="space-y-2" role="status">
          <span className="sr-only">Loading change history…</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      )}
      {history.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(history.error)}
        </p>
      )}
      {!history.isPending && !history.isError && entries.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No historical revisions recorded yet.
        </p>
      )}
      {entries.map((entry) => (
        <div
          key={entry.version}
          className="rounded-[var(--radius-input,6px)] border border-[var(--hairline,var(--border))] bg-[var(--surface-tray,var(--muted))]/45 p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Badge variant="outline" className="tabular-mono">
                v{entry.version}
              </Badge>
              <span className="font-medium text-foreground">
                {stateLabel(entry.new_state)}
              </span>
              {entry.new_state === 'scored' && (
                <span className="tabular-mono font-semibold text-foreground">
                  {entry.new_points_earned} pts
                </span>
              )}
            </div>
            <time className="text-[11px] text-muted-foreground">
              {new Date(entry.created_at).toLocaleString()}
            </time>
          </div>
          {entry.reason && (
            <p className="mt-1.5 text-muted-foreground">
              Reason: {entry.reason}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Compact icon trigger opening a right-hand SevenUI drawer displaying
 * versioned grade audit history for a student's assessment cell.
 */
export function GradeHistoryDrawer({
  gradeId,
  studentName,
  assessmentTitle,
  batchName,
  version,
  open,
  onOpenChange,
}: {
  gradeId: string;
  studentName: string;
  assessmentTitle: string;
  batchName: string;
  version: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`History for ${studentName} (${assessmentTitle})`}
          title="View grade change history"
          className="text-muted-foreground hover:text-foreground"
        >
          <HistoryIcon className="size-3.5" aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent variant="drawer-right" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Grade audit history</DialogTitle>
          <DialogDescription>
            {studentName} · {assessmentTitle} · {batchName} (v{version})
          </DialogDescription>
        </DialogHeader>
        {open && <GradeHistoryTimeline gradeId={gradeId} />}
      </DialogContent>
    </Dialog>
  );
}
