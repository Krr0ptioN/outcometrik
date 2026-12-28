# PERF-10.14 — Worker-driven online backfills

Use this prompt to implement [#210](https://github.com/Krr0ptioN/outcometrik/issues/210), referenced by parent [#160](https://github.com/Krr0ptioN/outcometrik/issues/160).

## Invocation

```text
SELECTED_ISSUE_NUMBER=210
SELECTED_ISSUE_TITLE=PERF-10.14 — Add a worker-driven online backfill framework
SELECTED_ISSUE_URL=https://github.com/Krr0ptioN/outcometrik/issues/210
PARENT_ISSUE_NUMBER=160
EXECUTION_MODE=implement-child
```

## Scope

Define a reusable, domain-owned contract for large or deferred data backfills.
PostgreSQL remains authoritative. Web startup migrations must not perform heavy
data work. Inspect existing job, outbox, fencing, migration-safety, and queue
patterns before adding abstractions; do not invent a domain task merely to check
the acceptance box.

## Required acceptance evidence

- Durable operation identity, checkpoint cursor, bounded batch size, progress,
  cancellation, lease/reclaim, and terminal status are modeled.
- Batches are throttled, idempotent, resumable, and compatible with active and
  rollback application versions.
- Retry/redelivery, duplicate delivery, partial failure, stale lease recovery,
  cancellation, and operator restart are tested.
- Migration lint metadata and reviewed small-operation exceptions are documented.
- Failure and progress visibility use safe stable error contracts and internal
  diagnostics; no raw exception or database details reach API responses.

## Constraints and validation

No production/shared-infrastructure execution, destructive migration, new dependency
without justification, or unrelated cleanup. Follow `AGENTS.md` and `docs/CODE_STYLE.md`.
Run targeted tests, Ruff, format checks, Django/migration checks, relevant shell/YAML
checks, and independent review. PR title must be conventional and body must include
`Closes #210` and `Ref: #160`.
