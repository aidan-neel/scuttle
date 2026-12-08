#!/bin/sh
# Usage: sh scripts/release/patch-latest-json.sh <tag> <fragments-dir>
# Swaps the updater fragments of a platform rebuild into a published release's latest.json.
# Drafts are skipped: Cut Release merges every platform when it publishes them.
set -eu

tag="$1"
fragments="$2"

if [ "$(gh release view "$tag" --json isDraft --jq .isDraft)" = "true" ]; then
  echo "$tag is a draft; Cut Release writes latest.json when it publishes it."
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

set -- merge --tag "$tag" --fragments "$fragments" --out "$work/next/latest.json"
mkdir -p "$work/current" "$work/next"
if gh release download "$tag" --pattern latest.json --dir "$work/current" 2>/dev/null; then
  set -- "$@" --base "$work/current/latest.json"
else
  echo "::warning::$tag has no latest.json yet; writing one with only this platform."
fi

bun scripts/release/merge-updater-manifest.ts "$@"
gh release upload "$tag" "$work/next/latest.json" --clobber
