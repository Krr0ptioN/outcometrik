# PERF-10.16 — Valid async pressure benchmark matrix

Use this prompt to implement [#212](https://github.com/Krr0ptioN/outcometrik/issues/212), referenced by parent [#160](https://github.com/Krr0ptioN/outcometrik/issues/160).

## Invocation

```text
SELECTED_ISSUE_NUMBER=212
SELECTED_ISSUE_TITLE=PERF-10.16 — Produce valid production-equivalent async pressure benchmarks
SELECTED_ISSUE_URL=https://github.com/Krr0ptioN/outcometrik/issues/212
PARENT_ISSUE_NUMBER=160
EXECUTION_MODE=measure-and-report
```

## Scope

Use the existing Python, DB, k6, and async-resilience harnesses and result schema.
Inspect each runner's supported arguments and current workload before running it.
The async profile must submit real report/import/scoring/publication jobs, create
measurable queue pressure, observe worker execution, verify durable completion and
PostgreSQL reconciliation, and exercise recovery where supported. Synchronous
read traffic alone is not async evidence.

## Required acceptance evidence

- Comparable baseline/treatment revisions use at least five alternating repetitions
  when resources permit; report median, range, and p50/p95/p99.
- Report throughput/RPS, errors, DB buffers/locks/query counts, Valkey memory/hits/
  evictions, queue lag, worker runtime/retries, end-to-end completion, correctness,
  and recovery.
- Record host/container limits, software versions, dataset identity, workload,
  concurrency, warm-up, duration, and limitations.
- Missing pressure, unsupported paths, or collector failures are INVALID/UNAVAILABLE,
  never zero. No net-positive claim is allowed inside measured noise.
- Raw output stays in ignored `performance/results/`; commit only compact reports,
  manifests, and links. Do not expose credentials.

## Constraints and validation

Do not create a parallel benchmark framework, run against production/shared infrastructure,
or weaken gates to obtain green output. Follow `AGENTS.md`, run the required validation
commands and relevant Nx/shell checks, independently review the report, and include exact
skips/blocks. PR title must be conventional and body must include `Closes #212` and `Ref: #160`.
