# PERF-10.15 — Celery scheduling, DLQ, and trace continuity

Use this prompt to implement [#211](https://github.com/Krr0ptioN/outcometrik/issues/211), referenced by parent [#160](https://github.com/Krr0ptioN/outcometrik/issues/160).

## Invocation

```text
SELECTED_ISSUE_NUMBER=211
SELECTED_ISSUE_TITLE=PERF-10.15 — Fence Celery scheduling and persist terminal worker failures
SELECTED_ISSUE_URL=https://github.com/Krr0ptioN/outcometrik/issues/211
PARENT_ISSUE_NUMBER=160
EXECUTION_MODE=implement-child
```

## Scope

Close the verified async reliability gaps around scheduler ownership, poison
messages, terminal failure visibility, task allowlisting, and trace continuity.
Audit current queues, outbox relay, Beat schedule, task registration, retry
policies, and job lifecycle before editing. Preserve the existing durable outbox
and PostgreSQL job state; do not replace them with Celery result state.

## Required acceptance evidence

- Beat/relay scheduling has a fenced single-owner contract with lease expiry and
  duplicate-scheduler tests.
- Exhausted worker failures are durable, operator-visible, and linked to job,
  task, queue, attempts, and correlation identity.
- Retry, poison-message, DLQ, replay, and authorization/idempotency behavior is
  explicit per task family and tested.
- Submission validates task names against registered task/queue ownership.
- W3C trace context or an explicit equivalent correlation contract survives API →
  outbox → broker task → worker → terminal failure.

## Constraints and validation

Do not weaken access control, audit integrity, at-least-once safety, or safe error
responses. Avoid new infrastructure dependencies unless justified. Follow `AGENTS.md`
and `docs/CODE_STYLE.md`; run focused tests plus Ruff, Django/migration checks,
relevant Compose/YAML checks, and independent review. PR title must be conventional
and body must include `Closes #211` and `Ref: #160`.
