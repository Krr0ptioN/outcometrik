# Infrastructure

Local Docker Compose definitions and infrastructure automation. Database-specific setup is in `db`.

## API deployment inventory

The deployment owner is GitHub Actions, through `.github/workflows/api.cd.yml`.
After the `CI` workflow succeeds for a push to `main`, that workflow builds and
publishes the immutable commit-tagged API image to GHCR and invokes the Render
deploy hook with the image URL. Render owns the `outcometrik-api` web service
declared in `infra/render.yaml`; its health URL is
`https://outcometrik.mardin.cc/api/health/status`.

The current Render integration is a single-service, replace-in-place deployment:
it has no second candidate service, candidate URL, or traffic-switch API. The
Render deploy hook therefore cannot truthfully provide the candidate identity
and traffic-switch caller required for a blue/green cutover. This repository
does not fabricate those resources.

## Guarded migration contract seam

`python manage.py pre_cutover_migrate` is the state-machine owner for the
pre-cutover sequence. It verifies the migration plan, creates and verifies a
backup identified by the deployment ID, acquires the PostgreSQL advisory lock,
applies forward-only migrations with bounded lock and statement timeouts, runs
system and candidate health checks, and fails closed on every rejected gate.
The command prints this machine-readable authorization only after every gate
passes:

```text
CUTOVER_ALLOWED=true deployment=<deployment-id>
```

`infra/scripts/guarded-cutover.sh` is the tested deployment-owner seam. A
future platform caller must pipe the complete command output into that script
and place the traffic-switch command after `--`; the script consumes the exact
authorization and refuses to invoke the command for missing, false, or
different-deployment authorization. For example:

```sh
set -o pipefail

python manage.py pre_cutover_migrate \
  --deployment-id "$DEPLOYMENT_ID" \
  --candidate-url "$CANDIDATE_URL" \
  | infra/scripts/guarded-cutover.sh \
      --deployment-id "$DEPLOYMENT_ID" -- ./switch-traffic "$CANDIDATE_URL"
```

The current Render owner does not execute this seam because it cannot supply a
candidate URL or a traffic-switch command. Connecting it to Render requires a
platform change that provides both, plus an operator-approved backup identity
and success signal. Until then, the existing container entrypoint keeps
`safe_migrate` in place; it must remain until the replacement deployment-owned
guard is operational.

Schema rollback is forward-only: failed or completed migrations are not
automatically reversed. Deployments must use a compatible forward fix and a
verified backup restore runbook when recovery is necessary. The guard blocks
traffic switching on plan, backup, lock, timeout, migration, system health,
candidate health, or authorization failure.
