#!/usr/bin/env bash
# Complete destruction of the temporary Outcometrik deployment and ALL of its data
# from both the Kubernetes cluster and the PostgreSQL/NFS backup host.
# Other namespaces and services remain untouched.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

KUBECONFIG_PATH="${KUBECONFIG:?KUBECONFIG must be set}"
K8S_SERVER="${K8S_SERVER:?K8S_SERVER must be set}"
PVE2_HOST="${PVE2_HOST:?PVE2_HOST must be set}"
DATA_LXC_ID="${DATA_LXC_ID:?DATA_LXC_ID must be set}"
VALKEY_HOST="${VALKEY_HOST:?VALKEY_HOST must be set}"
WEB_IMAGE_TAG="${WEB_IMAGE_TAG:-055c983}"

YES=false
DRY_RUN=false
KEEP_ARGO_ROLLOUTS=false
KEEP_LOCAL_IMAGES=false

usage() {
  cat <<'EOF'
Usage: destroy.sh [OPTIONS]

Completely destroys the temporary Outcometrik deployment and all of its data
from the Kubernetes cluster and configured data server.

Options:
  --yes                  Skip interactive confirmation prompt
  --dry-run              Print every destructive action without executing it
  --keep-argo-rollouts   Keep the argo-rollouts controller & CRDs installed
  --keep-local-images    Keep the local Docker outcometrik-web image
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes)
      YES=true
      shift 1
      ;;
    --dry-run)
      DRY_RUN=true
      shift 1
      ;;
    --keep-argo-rollouts)
      KEEP_ARGO_ROLLOUTS=true
      shift 1
      ;;
    --keep-local-images)
      KEEP_LOCAL_IMAGES=true
      shift 1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

kctl() {
  kubectl --kubeconfig="${KUBECONFIG_PATH}" --server="${K8S_SERVER}" "$@"
}

data_exec() {
  ssh -o BatchMode=yes -o ConnectTimeout=10 "${PVE2_HOST}" \
    "pct exec ${DATA_LXC_ID} -- /run/current-system/sw/bin/bash -lc $(printf '%q' "export PATH=/run/current-system/sw/bin:\$PATH; $1")"
}

run_action() {
  local desc="$1"
  shift
  if [[ "${DRY_RUN}" == "true" ]]; then
    echo "  [DRY-RUN] ${desc}: $*"
  else
    echo "  [EXEC] ${desc}"
    "$@"
  fi
}

echo "================================================================="
echo "Outcometrik Complete Destruction Plan"
echo "  Cluster:         ${K8S_SERVER} (ns: outcometrik)"
echo "  Data Server:     ${PVE2_HOST} LXC ${DATA_LXC_ID}"
echo "  Purge PG17:      DROP DATABASE outcometrik; DROP ROLE outcometrik;"
echo "  Purge NFS:       rm -rf /srv/nfs/datasets/outcometrik-backups"
echo "  Purge PV:        nfs-10g-outcometrik-backups"
echo "  Purge Rollouts:  $([[ "${KEEP_ARGO_ROLLOUTS}" == "true" ]] && echo "NO (--keep-argo-rollouts)" || echo "YES (ns: argo-rollouts + CRDs)")"
echo "  Purge Local Img: $([[ "${KEEP_LOCAL_IMAGES}" == "true" ]] && echo "NO (--keep-local-images)" || echo "YES (localhost:30500/outcometrik-web:${WEB_IMAGE_TAG})")"
echo "  Preserved:       resources outside the application namespace"
echo "================================================================="

if [[ "${DRY_RUN}" == "false" && "${YES}" == "false" ]]; then
  read -r -p "Type 'DELETE OUTCOMETRIK' to confirm complete destruction: " CONFIRM
  if [[ "${CONFIRM}" != "DELETE OUTCOMETRIK" ]]; then
    echo "Aborted."
    exit 1
  fi
fi

echo "==> [1/7] Deleting all Kubernetes workloads, CRs, PVCs, and runtime secret in ns: outcometrik"
run_action "Delete Kustomize prod bundle" \
  kctl delete -k "${REPO_ROOT}/cluster/kubernetes/compute/apps/outcometrik/prod" --ignore-not-found=true --wait=true --timeout=120s
run_action "Delete any lingering Jobs, AnalysisRuns, and temporary runtime secret" \
  kctl -n outcometrik delete job,analysisrun,rollout,analysistemplate,deployment,service,pvc,configmap,pdb,networkpolicy,serviceaccount --all --ignore-not-found=true
run_action "Delete secret/outcometrik-runtime" \
  kctl -n outcometrik delete secret outcometrik-runtime --ignore-not-found=true

if [[ "${DRY_RUN}" == "false" ]]; then
  echo "    Waiting for all pods in ns: outcometrik to terminate..."
  kctl -n outcometrik wait --for=delete pod --all --timeout=120s >/dev/null 2>&1 || true
fi

echo "==> [2/7] Deleting static PV nfs-10g-outcometrik-backups & NFS backup directory"
run_action "Delete PV nfs-10g-outcometrik-backups" \
  kctl delete pv nfs-10g-outcometrik-backups --ignore-not-found=true
run_action "Remove the PostgreSQL backup directory on the data server" \
  data_exec "rm -rf /srv/nfs/datasets/outcometrik-backups"

echo "==> [3/7] Dropping PostgreSQL 17 database and role 'outcometrik' on the data server"
run_action "Terminate sessions & DROP DATABASE/ROLE outcometrik" \
  data_exec "
    su - postgres -s /run/current-system/sw/bin/sh -c \"psql -v ON_ERROR_STOP=1\" <<'SQL'
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = 'outcometrik' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS outcometrik;
DROP ROLE IF EXISTS outcometrik;
SQL
  "

echo "==> [4/7] Defense-in-depth Valkey key scrub (outcometrik:* only)"
run_action "Scrub any outcometrik:* keys on shared Valkey (leaving infisical untouched)" \
  data_exec "
    for db in 0 1 2 3; do
      keys=\$(valkey-cli -h "${VALKEY_HOST}" -n \"\$db\" --scan --pattern 'outcometrik:*' || true)
      if [ -n \"\$keys\" ]; then
        printf '%s\n' \"\$keys\" | xargs -r valkey-cli -h "${VALKEY_HOST}" -n \"\$db\" del >/dev/null
      fi
    done
  "

echo "==> [5/7] Cleaning up Argo Rollouts controller & CRDs"
if [[ "${KEEP_ARGO_ROLLOUTS}" == "false" ]]; then
  run_action "Delete Argo Rollouts Kustomize bundle" \
    kctl delete -k "${REPO_ROOT}/cluster/kubernetes/platform/argo-rollouts" --ignore-not-found=true --wait=true --timeout=120s
  run_action "Delete argo-rollouts namespace" \
    kctl delete namespace argo-rollouts --ignore-not-found=true --wait=true --timeout=120s
else
  echo "    Skipped (--keep-argo-rollouts)."
fi

echo "==> [6/7] Cleaning up local Docker web image"
if [[ "${KEEP_LOCAL_IMAGES}" == "false" ]] && command -v docker >/dev/null 2>&1; then
  run_action "Remove local image localhost:30500/outcometrik-web:${WEB_IMAGE_TAG}" \
    docker rmi -f "localhost:30500/outcometrik-web:${WEB_IMAGE_TAG}"
else
  echo "    Skipped."
fi

echo "==> [7/7] Post-destruction verification audit"
if [[ "${DRY_RUN}" == "true" ]]; then
  echo "    [DRY-RUN] Audit skipped (no changes were made)."
  exit 0
fi

FAIL=0
REMAINING_PODS="$(kctl -n outcometrik get pods --no-headers 2>/dev/null | wc -l | tr -d '[:space:]')"
if [[ "${REMAINING_PODS}" != "0" ]]; then
  echo "    FAIL: ${REMAINING_PODS} pods still exist in ns: outcometrik" >&2
  FAIL=1
else
  echo "    OK: 0 pods in ns: outcometrik"
fi

if kctl get pv nfs-10g-outcometrik-backups >/dev/null 2>&1; then
  echo "    FAIL: PV nfs-10g-outcometrik-backups still exists" >&2
  FAIL=1
else
  echo "    OK: PV nfs-10g-outcometrik-backups deleted"
fi

if [[ "${KEEP_ARGO_ROLLOUTS}" == "false" ]] && kctl get ns argo-rollouts >/dev/null 2>&1; then
  echo "    FAIL: namespace argo-rollouts still exists" >&2
  FAIL=1
elif [[ "${KEEP_ARGO_ROLLOUTS}" == "false" ]]; then
  echo "    OK: namespace argo-rollouts deleted"
fi

PG_CHECK="$(data_exec "su - postgres -s /run/current-system/sw/bin/sh -c \"psql -tAc \\\"SELECT datname FROM pg_database WHERE datname IN ('outcometrik','infisical') ORDER BY datname\\\"\"")"
if echo "${PG_CHECK}" | grep -qx "outcometrik"; then
  echo "    FAIL: PostgreSQL database 'outcometrik' still exists!" >&2
  FAIL=1
else
  echo "    OK: PostgreSQL database 'outcometrik' dropped"
fi
if echo "${PG_CHECK}" | grep -qx "infisical"; then
  echo "    OK: PostgreSQL database 'infisical' intact"
else
  echo "    WARN: PostgreSQL database 'infisical' not found" >&2
fi

if data_exec "test -d /srv/nfs/datasets/outcometrik-backups"; then
  echo "    FAIL: /srv/nfs/datasets/outcometrik-backups still exists" >&2
  FAIL=1
else
  echo "    OK: /srv/nfs/datasets/outcometrik-backups deleted"
fi

if [[ "${FAIL}" -ne 0 ]]; then
  echo "ERROR: Post-destruction audit detected leftover resources." >&2
  exit 1
fi

echo ""
echo "================================================================="
echo "Outcometrik completely destroyed from cluster and data server!"
echo "================================================================="
