#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
export npm_config_prefix="$scratch/global"
mkdir -p "$npm_config_prefix/lib/node_modules" "$scratch/consumer"
cd "$scratch/consumer"
printf '%s\n' '{"private":true}' > package.json
npm link --ignore-scripts --no-save --no-audit --no-fund "$root"
EXPECTED_ROOT="$root" node --input-type=module -e '
  import assert from "node:assert/strict";
  import { realpathSync } from "node:fs";
  import { join } from "node:path";
  import { fileURLToPath } from "node:url";
  import { runDurableChat } from "@rwjblue/pi-durable-ui";
  assert.equal(typeof runDurableChat, "function");
  assert.equal(fileURLToPath(import.meta.resolve("@rwjblue/pi-durable-ui")), join(realpathSync(process.env.EXPECTED_ROOT), "index.ts"));
'
npm exec --offline -- pi-durable-ui-self-test --help
