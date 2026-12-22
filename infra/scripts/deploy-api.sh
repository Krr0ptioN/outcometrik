#!/usr/bin/env bash
set -euo pipefail

image="${1:?usage: deploy-api.sh <image-digest> <region> <django-secret-parameter> <database-url-parameter> <log-group>}"
region="${2:?missing AWS region}"
secret_name="${3:?missing Django secret parameter name}"
database_url_parameter_name="${4:?missing database URL parameter name}"
log_group="${5:?missing CloudWatch log group}"

if [[ ! "$image" =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]]; then
  echo "Expected an immutable GHCR image digest reference." >&2
  exit 2
fi
if [[ ! "$region" =~ ^[a-z]{2}(-gov)?-[a-z]+-[0-9]+$ ||
      ! "$secret_name" =~ ^/[A-Za-z0-9_./-]+$ ||
      ! "$database_url_parameter_name" =~ ^/[A-Za-z0-9_./-]+$ ||
      ! "$log_group" =~ ^/[A-Za-z0-9_./-]+$ ]]; then
  echo "Invalid non-secret deployment configuration." >&2
  exit 2
fi

exec 9>/run/lock/outcometrik-api-deploy.lock
flock -n 9 || {
  echo "Another API deployment is already running." >&2
  exit 1
}

nginx_config=/etc/nginx/conf.d/outcometrik.conf
upstream_file=/etc/nginx/outcometrik-upstream.conf
if ! grep -q 'upstream outcometrik_api' "$nginx_config"; then
  python3 - "$nginx_config" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
content = path.read_text()
limit = "limit_conn_zone $binary_remote_addr zone=api_conn:10m;\n"
proxy = "proxy_pass http://127.0.0.1:8000;"
if limit not in content or proxy not in content:
    raise SystemExit("Existing Nginx configuration does not match the expected API proxy.")
content = content.replace(
    limit,
    limit + "upstream outcometrik_api {\n  include /etc/nginx/outcometrik-upstream.conf;\n}\n",
    1,
)
content = content.replace(proxy, "proxy_pass http://outcometrik_api;", 1)
temporary = path.with_name(path.name + ".new")
temporary.write_text(content)
temporary.chmod(path.stat().st_mode & 0o777)
temporary.replace(path)
PY
fi

if [[ ! -f "$upstream_file" ]]; then
  printf 'server 127.0.0.1:8000;\n' >"$upstream_file"
fi

api_healthy() {
  local port="$1"
  for attempt in 1 2 3 4 5; do
    if python3 -c "from urllib.request import urlopen; r=urlopen('http://127.0.0.1:$port/api/health/status', timeout=2); raise SystemExit(0 if r.status == 200 else 1)" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

configured_port="$(sed -nE 's/^server 127\.0\.0\.1:(800[01]);$/\1/p' "$upstream_file")"
if [[ "$configured_port" != 8000 && "$configured_port" != 8001 ]]; then
  echo "Invalid active API upstream configuration." >&2
  exit 1
fi
if [[ -f "$upstream_file.previous" ]] && ! api_healthy "$configured_port"; then
  previous_port="$(sed -nE 's/^server 127\.0\.0\.1:(800[01]);$/\1/p' "$upstream_file.previous")"
  if ! api_healthy "$previous_port"; then
    echo "Neither the pending nor previous API upstream is healthy; deployment stopped." >&2
    exit 1
  fi
  cp "$upstream_file.previous" "$upstream_file.new"
  mv "$upstream_file.new" "$upstream_file"
fi
if ! nginx -t >/dev/null 2>&1 || ! systemctl reload nginx; then
  echo "Nginx could not load the API upstream configuration." >&2
  exit 1
fi
rm -f "$upstream_file.previous"

current_port="$(sed -nE 's/^server 127\.0\.0\.1:(800[01]);$/\1/p' "$upstream_file")"
slot_marker=/etc/outcometrik/active-slot
previous_slot_marker=""
if [[ -f "$slot_marker" ]]; then
  previous_slot_marker="$(cat "$slot_marker")"
fi
case "$current_port" in
  8000) active_slot=blue; candidate_slot=green; candidate_port=8001 ;;
  8001) active_slot=green; candidate_slot=blue; candidate_port=8000 ;;
  *) echo "Invalid active API upstream configuration." >&2; exit 1 ;;
esac

old_container="outcometrik-api-$active_slot"
if ! docker inspect "$old_container" >/dev/null 2>&1 &&
   docker inspect outcometrik-api >/dev/null 2>&1; then
  old_container=outcometrik-api
fi
candidate_container="outcometrik-api-$candidate_slot"

docker pull "$image" >/dev/null
repo_digests="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image")"
if ! grep -Fxq -- "$image" <<<"$repo_digests"; then
  echo "Pulled image does not report the requested repository digest." >&2
  exit 1
fi
expected_image_id="$(docker image inspect --format '{{.Id}}' "$image")"

secret="$(aws ssm get-parameter --name "$secret_name" --with-decryption --query Parameter.Value --output text)"
database_url="$(aws ssm get-parameter --name "$database_url_parameter_name" --with-decryption --query Parameter.Value --output text)"
umask 077
{
  printf 'DJANGO_SECRET_KEY=%s\n' "$secret"
  printf 'DATABASE_URL=%s\n' "$database_url"
} >/etc/outcometrik/secret.env
chmod 0600 /etc/outcometrik/secret.env
unset secret database_url

docker rm -f "$candidate_container" >/dev/null 2>&1 || true
docker run --detach \
  --name "$candidate_container" \
  --restart unless-stopped \
  --publish "127.0.0.1:$candidate_port:8000" \
  --env-file /etc/outcometrik/app.env \
  --env-file /etc/outcometrik/secret.env \
  --log-driver awslogs \
  --log-opt "awslogs-region=$region" \
  --log-opt "awslogs-group=$log_group" \
  --log-opt "awslogs-stream=api-$(date +%s)" \
  --log-opt awslogs-create-group=false \
  "$image" >/dev/null

healthy=false
for attempt in $(seq 1 60); do
  if python3 -c "from urllib.request import urlopen; r=urlopen('http://127.0.0.1:$candidate_port/api/health/status', timeout=2); raise SystemExit(0 if r.status == 200 else 1)" >/dev/null 2>&1; then
    healthy=true
    break
  fi
  sleep 2
done
if [[ "$healthy" != true ]]; then
  docker rm -f "$candidate_container" >/dev/null 2>&1 || true
  echo "Candidate API failed its database-backed health check; active traffic was not changed." >&2
  exit 1
fi

candidate_image_id="$(docker inspect --format '{{.Image}}' "$candidate_container")"
if [[ "$candidate_image_id" != "$expected_image_id" ]]; then
  docker rm -f "$candidate_container" >/dev/null 2>&1 || true
  echo "Candidate container content does not match the requested image digest." >&2
  exit 1
fi

previous_upstream="$(cat "$upstream_file")"
printf '%s\n' "$previous_upstream" >"$upstream_file.previous.new"
mv "$upstream_file.previous.new" "$upstream_file.previous"
rollback_armed=false
rollback_deployment() {
  if [[ "$rollback_armed" == true ]]; then
    printf '%s\n' "$previous_upstream" >"$upstream_file.rollback"
    mv "$upstream_file.rollback" "$upstream_file"
    if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
      rm -f "$upstream_file.previous"
      if [[ -n "$previous_slot_marker" ]]; then
        printf '%s\n' "$previous_slot_marker" >"$slot_marker.rollback"
        mv "$slot_marker.rollback" "$slot_marker"
      else
        rm -f "$slot_marker"
      fi
      docker rm -f "$candidate_container" >/dev/null 2>&1 || true
    else
      echo "Rollback could not reload the previous Nginx route; candidate container and recovery marker were retained." >&2
    fi
  fi
}
trap rollback_deployment EXIT
trap 'exit 1' HUP INT TERM
rollback_armed=true
printf 'server 127.0.0.1:%s;\n' "$candidate_port" >"$upstream_file.new"
mv "$upstream_file.new" "$upstream_file"
if ! nginx -t >/dev/null 2>&1 || ! systemctl reload nginx; then
  echo "Nginx could not activate the candidate; rollback is being attempted." >&2
  exit 1
fi

active_image_id="$(docker inspect --format '{{.Image}}' "$candidate_container")"
if [[ "$active_image_id" != "$expected_image_id" ]]; then
  echo "Post-switch image verification failed; previous routing was restored." >&2
  exit 1
fi

if ! api_healthy "$candidate_port"; then
  echo "Candidate failed its post-switch health check; previous routing will be restored." >&2
  exit 1
fi

printf '%s\n' "$candidate_slot" >"$slot_marker.new"
mv "$slot_marker.new" "$slot_marker"
sleep 35
if ! api_healthy "$candidate_port"; then
  echo "Candidate became unhealthy during the drain interval; previous routing will be restored." >&2
  exit 1
fi

active_image_id="$(docker inspect --format '{{.Image}}' "$candidate_container")"
if [[ "$active_image_id" != "$expected_image_id" ]]; then
  echo "Post-deployment image verification failed; previous routing will be restored." >&2
  exit 1
fi
rollback_armed=false

if [[ -n "$old_container" ]]; then
  docker rm -f "$old_container" >/dev/null 2>&1 || true
fi
rm -f "$upstream_file.previous"
echo "DEPLOYED_IMAGE=$image"
