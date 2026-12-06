#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

version="${1:?Usage: bash scripts/prepare-release.sh X.Y.Z}"
[[ $# == 1 ]]
notes="$(mktemp)"
trap 'rm -f "$notes"' EXIT
node scripts/changelog.mjs prepare CHANGELOG.md "$version" > "$notes"
npm version "$version" --no-git-tag-version --ignore-scripts
mv "$notes" CHANGELOG.md
