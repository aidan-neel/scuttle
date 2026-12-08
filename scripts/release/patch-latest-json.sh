#!/bin/sh
# Usage: sh scripts/release/patch-latest-json.sh <tag> <fragments-dir> [assets-dir]
# Uploads platform assets (when assets-dir is given) and swaps this platform's updater fragments
# into a published release's latest.json. Prepares and validates latest.json BEFORE uploading
# assets so a failed manifest download never leaves replaced binaries with a stale signature.
# Drafts upload only assets: Cut Release writes latest.json when it publishes them.
set -eu

tag="$1"
fragments="$2"
assets_dir="${3:-}"

draft=$(gh release view "$tag" --json isDraft --jq .isDraft)
if [ "$draft" = "true" ]; then
  if [ -n "$assets_dir" ]; then
    ls -l "$assets_dir"
    gh release upload "$tag" "$assets_dir"/* --clobber
  fi
  echo "$tag is a draft; Cut Release writes latest.json when it publishes it."
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

set -- merge --tag "$tag" --fragments "$fragments" --out "$work/next/latest.json"
mkdir -p "$work/current" "$work/next"
# A failed download must stop here, before any installer bytes are replaced.
assets=$(gh release view "$tag" --json assets --jq '.assets[].name')
if printf '%s\n' "$assets" | grep -qx 'latest\.json'; then
  gh release download "$tag" --pattern latest.json --dir "$work/current"
  set -- "$@" --base "$work/current/latest.json"
else
  echo "::warning::$tag has no latest.json yet; writing one with only this platform."
fi

bun scripts/release/merge-updater-manifest.ts "$@"
if [ -n "$assets_dir" ]; then
  ls -l "$assets_dir"
  gh release upload "$tag" "$assets_dir"/* "$work/next/latest.json" --clobber
else
  gh release upload "$tag" "$work/next/latest.json" --clobber
fi
