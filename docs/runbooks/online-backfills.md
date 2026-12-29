# Online backfills

Large or deferred data changes run through `jobs.BackfillOperation` and a
domain-owned `BackfillDefinition`. They do not run during Django startup or as
an unbounded `RunPython` migration.

Each definition must provide a stable name and version, return an ordered
bounded batch from a JSON checkpoint, and apply that batch idempotently. The
framework commits the mutation and the next checkpoint in one transaction.
Redelivery therefore repeats the current batch without advancing the cursor;
the adapter must make that repeat safe.

Operations are fenced by a lease token. An expired lease is reclaimed by a
later worker, while a stale worker cannot commit its result. Operators can set
`cancel_requested` through `BackfillService.cancel`; cancellation takes effect
between committed batches. `batch_size`, `total_items`, `progress`, and
`available_at` provide bounded work, progress visibility, and throttling.

Definitions are versioned so a rollback worker can continue an operation only
when it implements the same definition version. A worker with an unavailable
version records the stable `definition_unavailable` error and does not mutate
data.

For a migration that introduces or seeds a backfill, keep PostgreSQL as the
source of truth and add both reviewed migration metadata and a resumability
marker beside any data operation:

```python
# migration-safety: reviewed reason=online-backfill
# migration-safety: resumable batch_size=500 checkpoint=id
```

The migration should create the control-plane schema only. The worker performs
the data work after deployment, and the operator should verify progress,
failure code, cancellation, and lease recovery before removing compatibility
code in a later release.
