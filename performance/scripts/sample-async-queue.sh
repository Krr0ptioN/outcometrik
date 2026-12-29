#!/usr/bin/env bash
# Sample broker list depths during a live async run. The collector derives peak
# pressure only from this time series; no post-drain depth is substituted.
set -euo pipefail

OUTPUT_FILE="$1"
INTERVAL_SECONDS="${2:-1}"
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:?COMPOSE_PROJECT_NAME is required}"
mkdir -p "$(dirname "$OUTPUT_FILE")"
: > "$OUTPUT_FILE"

while :; do
  timestamp="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
  if raw="$(docker compose -f infra/compose.yaml -f infra/compose.load.yaml exec -T valkey sh -c \
    'cli=$(command -v valkey-cli || command -v redis-cli) || exit 1
     "$cli" ping >/dev/null || exit 1
     echo 0
     "$cli" --scan | while IFS= read -r key; do "$cli" llen "$key" 2>/dev/null || true; done' 2>/dev/null)" && [ -n "$raw" ]; then
    depth="$(printf '%s\n' "$raw" | awk 'BEGIN { max=0 } $1 ~ /^[0-9]+$/ && $1 > max { max=$1 } END { print max }')"
    if [[ "$depth" =~ ^[0-9]+$ ]]; then
      printf '{"timestamp":"%s","depth":%s}\n' "$timestamp" "$depth" >> "$OUTPUT_FILE"
    fi
  fi
  sleep "$INTERVAL_SECONDS"
done
