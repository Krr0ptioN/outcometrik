#!/usr/bin/env bash
# Run the bounded async resilience profile against the isolated load stack.
#
# This script deliberately requires an evidence JSON file. The k6 generator and
# the database/broker collectors are separate concerns; a missing collector must
# produce INVALID evidence rather than a green benchmark with invented zeros.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

SCENARIO="${ASYNC_RESILIENCE_SCENARIO:-async}"
OUTPUT_DIR="${ASYNC_RESILIENCE_OUTPUT_DIR:-performance/results/async-resilience-$(date -u +%Y%m%dT%H%M%SZ)}"
EVIDENCE_FILE="${ASYNC_RESILIENCE_EVIDENCE_FILE:-$OUTPUT_DIR/evidence.json}"
MANIFEST_FILE="$OUTPUT_DIR/manifest.json"
RUN_ID="$(basename "$OUTPUT_DIR")"
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-outcometrik-async-${RUN_ID}}"
WITH_OBSERVABILITY="${ASYNC_RESILIENCE_WITH_OBSERVABILITY:-true}"
RUN_K6="${ASYNC_RESILIENCE_RUN_K6:-true}"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%S%z)"
export PERF_REPORT_EXPORT_MAX_ROWS="${PERF_REPORT_EXPORT_MAX_ROWS:-0}"
QUEUE_SAMPLES_FILE="$OUTPUT_DIR/queue-samples.jsonl"
K6_SUMMARY_FILE="$OUTPUT_DIR/k6-summary.json"
FINISHED_AT=""
K6_EXIT_CODE=""

mkdir -p "$OUTPUT_DIR"
export K6_SUMMARY_PATH="$K6_SUMMARY_FILE"

if [ "$RUN_K6" = true ]; then
  args=(--scenario "$SCENARIO" --seed)
  if [ "$WITH_OBSERVABILITY" = true ]; then
    args+=(--with-observability)
  fi
  ./performance/scripts/sample-async-queue.sh "$QUEUE_SAMPLES_FILE" >/dev/null 2>&1 &
  QUEUE_SAMPLER_PID=$!
  ./performance/scripts/run-k6-load.sh "${args[@]}" &
  K6_PID=$!
  K6_EXIT_CODE=0
  wait "$K6_PID" || K6_EXIT_CODE=$?
  kill "$QUEUE_SAMPLER_PID" >/dev/null 2>&1 || true
  wait "$QUEUE_SAMPLER_PID" >/dev/null 2>&1 || true
fi
FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%S%z)"
export ASYNC_K6_EXIT_CODE="$K6_EXIT_CODE"

RECOVERY_STARTED="$(date +%s)"
HEALTH_OK=false
for _ in 1 2 3; do
  if curl -fsS --max-time 5 "${ASYNC_RESILIENCE_BASE_URL:-http://127.0.0.1:${API_HOST_PORT:-8000}}/api/health/status" >/dev/null; then
    HEALTH_OK=true
  else
    HEALTH_OK=false
    break
  fi
  sleep 2
done
if [ "$HEALTH_OK" = true ]; then
  export HEALTH_STABLE_AFTER_RECOVERY=true
  export ASYNC_RECOVERY_TIME_SECONDS="$(( $(date +%s) - RECOVERY_STARTED ))"
else
  export HEALTH_STABLE_AFTER_RECOVERY=false
fi

if docker compose -f infra/compose.yaml -f infra/compose.load.yaml exec -T worker \
    celery -A config inspect ping --timeout=5 >/dev/null 2>&1; then
  export CELERY_CONSUMERS_RECOVERED=true
else
  export CELERY_CONSUMERS_RECOVERED=false
fi

if [ "${ASYNC_RESILIENCE_COLLECT_DJANGO:-true}" = true ]; then
  COLLECTOR_LOG="$OUTPUT_DIR/collector.log"
  if ! POSTGRES_HOST="127.0.0.1" POSTGRES_PORT="${PERF_POSTGRES_HOST_PORT:-5433}" \
    POSTGRES_DB="${PERF_POSTGRES_DB:-outcometrik_perf}" \
    POSTGRES_USER="${PERF_POSTGRES_USER:-outcometrik}" \
    POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-}" \
    CELERY_BROKER_URL="${CELERY_BROKER_URL:-redis://127.0.0.1:6379/0}" \
    PYTHONPATH="$REPO_ROOT/performance" \
    uv run --project apps/api python performance/scripts/collect-async-evidence.py \
      --started-at "$STARTED_AT" --finished-at "$FINISHED_AT" \
      --queue-samples "$QUEUE_SAMPLES_FILE" --k6-summary "$K6_SUMMARY_FILE" \
      --output "$EVIDENCE_FILE" 2>"$COLLECTOR_LOG"; then
    collector_reason="collector failed; see $COLLECTOR_LOG"
    K6_EXIT_CODE_JSON="${K6_EXIT_CODE:-null}"
    cat > "$EVIDENCE_FILE" <<EOF
{"sample_count":0,"pressure_reached":null,"correlation_evidence_available":null,"reconciliation_executed":null,"required_consumers_recovered":null,"health_stable_after_recovery":null,"trace_coverage":null,"recovery_time_seconds":null,"k6_exit_code":$K6_EXIT_CODE_JSON,"http_error_rate":null,"unexpected_http_5xx":null,"collector_failures":["django: ${collector_reason:-collector failed}"],"collection_error":"Django evidence collection failed: ${collector_reason:-collector failed}","workflow_coverage":null,"incorrect_results":null,"inconsistent_publications":null,"unauthorized_artifact_access":null,"invalid_state_transitions":null}
EOF
  fi
fi

if [ ! -f "$EVIDENCE_FILE" ]; then
  cat > "$EVIDENCE_FILE" <<'EOF'
{
  "sample_count": 0,
  "accepted_jobs": null,
  "peak_queue_depth": null,
  "pressure_reached": null,
  "correlation_evidence_available": null,
  "reconciliation_executed": null,
  "required_consumers_recovered": null,
  "health_stable_after_recovery": null,
  "trace_coverage": null,
  "recovery_time_seconds": null,
  "k6_exit_code": null,
  "http_error_rate": null,
  "unexpected_http_5xx": null,
  "collector_failures": ["async evidence collector disabled"],
  "collection_error": "Async evidence collector disabled",
  "workflow_coverage": null,
  "incorrect_results": null,
  "inconsistent_publications": null,
  "unauthorized_artifact_access": null,
  "invalid_state_transitions": null
}
EOF
fi

python3 - "$MANIFEST_FILE" <<'PY'
import json
import os
import subprocess
import sys
from datetime import datetime, timezone

path = sys.argv[1]
def _seconds(value):
    value = str(value).strip().lower()
    if value.endswith("ms"):
        return float(value[:-2]) / 1000
    if value.endswith("s"):
        return float(value[:-1])
    if value.endswith("m"):
        return float(value[:-1]) * 60
    return float(value)

try:
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
except (OSError, subprocess.CalledProcessError):
    sha = "unknown"
manifest = {
    "run_id": os.path.basename(os.path.dirname(path)),
    "git_sha": sha,
    "measured_at": datetime.now(timezone.utc).isoformat(),
    "scenario": os.environ.get("ASYNC_RESILIENCE_SCENARIO", "async"),
    "revision": os.environ.get("ASYNC_REVISION", "unknown"),
    "sequence": int(os.environ.get("ASYNC_SEQUENCE", "0")),
    "repetition": int(os.environ.get("ASYNC_REPETITION", "0")),
    "dataset_profile": os.environ.get("PERF_PROFILE", "smoke"),
    "workload_profile": os.environ.get("PERF_WORKLOAD_PROFILE", "async-import-scoring-publication-report"),
    "concurrency": int(os.environ.get("ASYNC_PEAK_VUS", "10")),
    "warmup": os.environ.get("ASYNC_WARMUP", "15s"),
    "duration": sum(_seconds(value) for value in (os.environ.get("ASYNC_WARMUP", "15s"), os.environ.get("ASYNC_PRESSURE_RAMP", "15s"), os.environ.get("ASYNC_PRESSURE_HOLD", "45s"), os.environ.get("ASYNC_RECOVERY", "30s"))) + 10,
    "host_limits": {"cpu_count": os.cpu_count()},
    "limitations": ["raw k6 output is not committed", "collector failures are INVALID/UNAVAILABLE", "revision comparisons require five alternating repetitions"],
    "fault_profile": os.environ.get("ASYNC_RESILIENCE_FAULT_PROFILE", "none"),
}
with open(path, "w", encoding="utf-8") as stream:
    json.dump(manifest, stream, indent=2)
    stream.write("\n")
PY

PYTHONPATH="$REPO_ROOT/performance" python3 -m async_resilience.cli \
  --evidence "$EVIDENCE_FILE" \
  --manifest "$MANIFEST_FILE" \
  --output-dir "$OUTPUT_DIR" \
  --recovery-deadline-seconds "${ASYNC_RECOVERY_DEADLINE_SECONDS:-300}" \
  --minimum-samples "${ASYNC_MINIMUM_SAMPLES:-20}"
