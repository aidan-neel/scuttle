#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin"
if [[ ${1:-} == --probe ]]; then
  for tool in bun git tar; do
    command -v "$tool" >/dev/null
  done
  exit
fi

root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
cd "$root"
tar -xf -
git init -q
CI=1 bun install --frozen-lockfile
bun run test
