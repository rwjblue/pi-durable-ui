#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${GITHUB_REF:-}" != refs/heads/main || "${GITHUB_SHA:-}" != "$(git rev-parse HEAD)" ]]; then
  echo 'Dispatch from main and check out that exact commit.' >&2
  exit 1
fi
version="$(node -p 'require("./package.json").version')"
if [[ "${RELEASE_TAG:-}" != "v$version" ]]; then
  echo "Expected release tag v$version." >&2
  exit 1
fi
if [[ "$(git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}")" != "$GITHUB_SHA" ]]; then
  echo "$RELEASE_TAG must point to the dispatched main commit." >&2
  exit 1
fi
if [[ "${RELEASE_MODE:-}" == stage && "${GITHUB_REF_PROTECTED:-}" != true ]]; then
  echo 'Staging requires protected main.' >&2
  exit 1
fi
