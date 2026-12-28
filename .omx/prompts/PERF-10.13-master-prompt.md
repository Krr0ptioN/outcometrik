# PERF-10.13 — Deployment-owned guarded migrations

Use this prompt to implement [#209](https://github.com/Krr0ptioN/outcometrik/issues/209), referenced by parent [#160](https://github.com/Krr0ptioN/outcometrik/issues/160).

## Invocation

```text
SELECTED_ISSUE_NUMBER=209
SELECTED_ISSUE_TITLE=PERF-10.13 — Integrate guarded migrations with the deployment owner
SELECTED_ISSUE_URL=https://github.com/Krr0ptioN/outcometrik/issues/209
PARENT_ISSUE_NUMBER=160
EXECUTION_MODE=implement-child
```

## Scope

Connect the existing `pre_cutover_migrate` state machine to the repository's
real deployment owner. Inspect `infra/render.yaml`, `.github/workflows/api.cd.yml`,
`infra/README.md`, backup scripts, and current deployment inventory first. If no
platform can provide a candidate URL and traffic-switch caller, implement only a
tested contract seam, document the external dependency, and do not fabricate a
blue/green deployment.

## Required acceptance evidence

- Candidate identity/URL, deployment owner, backup identity/success, and cutover caller are explicit.
- `pre_cutover_migrate` runs before traffic switching and `CUTOVER_ALLOWED` is consumed by the caller.
- Plan, backup, advisory lock, bounded timeouts, migration, system health, candidate health, and cutover failures block switching.
- Forward-only schema rollback posture is documented; `safe_migrate` remains until the replacement is operational.
- Contract/integration tests cover success and each abort path without production access.
- Runbook and deployment inventory describe the actual integration, not the intended one.

## Constraints and validation

Do not touch production or shared BioLab infrastructure, reverse migrations automatically,
weaken migration linting, or expose exception details. Follow `AGENTS.md` branch/PR rules,
read `docs/CODE_STYLE.md`, run targeted tests, Ruff, Django checks, migration checks, shell/YAML
validation, and obtain independent review. PR title must be conventional and body must include
`Closes #209` and `Ref: #160`.
