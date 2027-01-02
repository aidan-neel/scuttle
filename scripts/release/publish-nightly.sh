#!/bin/sh
# Usage: sh scripts/release/publish-nightly.sh <version> <commit> <fragments-dir> <assets-dir>
# Moves the rolling "nightly" GitHub prerelease to a new build. Every file name carries its version,
# so installed apps keep downloading the previous build until latest.json points at this one.
set -eu

version="$1"
commit="$2"
fragments="$3"
assets_dir="$4"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

bun scripts/release/merge-updater-manifest.ts merge --tag nightly --nightly-version "$version" \
  --repo "$GH_REPO" --artifacts "$assets_dir" \
  --fragments "$fragments" --require-all --out "$work/latest.json"

previous=""
if gh release view nightly --json assets --jq '.assets[].name' >"$work/assets" 2>"$work/error"; then
  if grep -Fxq latest.json "$work/assets"; then
    mkdir "$work/live"
    gh release download nightly --pattern latest.json --dir "$work/live"
    previous=$(bun scripts/release/nightly.ts check --version "$version" <"$work/live/latest.json")
  fi
elif grep -Fq 'release not found' "$work/error"; then
  gh release create nightly --prerelease --latest=false --target "$commit" \
    --title "Scuttle Nightly" --notes "Scuttle $version"
else
  cat "$work/error" >&2
  exit 1
fi

gh release upload nightly "$assets_dir/Scuttle_${version}_"* --clobber

# Move the tag before switching the feed in case GitHub rejects the workflow permissions.
gh api -X PATCH "repos/$GH_REPO/git/refs/tags/nightly" -f "sha=$commit" -F force=true --silent
gh release edit nightly --prerelease --latest=false --target "$commit" \
  --title "Scuttle Nightly" --notes "Scuttle $version, built from $commit."

# gh --clobber deletes the old asset before uploading its replacement.
if ! gh release upload nightly "$work/latest.json" --clobber; then
  if [ -n "$previous" ]; then
    echo "Restoring latest.json for $previous." >&2
    gh release upload nightly "$work/live/latest.json" --clobber
  fi
  exit 1
fi

bun scripts/release/nightly.ts stale --version "$version" --previous "$previous" <"$work/assets" >"$work/stale"
while IFS= read -r asset; do
  gh release delete-asset nightly "$asset" --yes </dev/null
done <"$work/stale"
