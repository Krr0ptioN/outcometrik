#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
terraform_dir="$repo_root/infra/terraform"
public_env="$terraform_dir/terraform.env"
local_env="$terraform_dir/terraform.local.env"

if [[ -f "$public_env" ]]; then
  set -a
  # This tracked file contains only non-secret Terraform defaults.
  source "$public_env"
  set +a
fi

if [[ -f "$local_env" ]]; then
  set -a
  # Local contact details stay out of version control.
  source "$local_env"
  set +a
fi

terraform_bin="$(command -v terraform || true)"
if [[ -z "$terraform_bin" ]]; then
  echo "Terraform is not installed or not available on PATH." >&2
  exit 127
fi

exec "$terraform_bin" "-chdir=$terraform_dir" "$@"
