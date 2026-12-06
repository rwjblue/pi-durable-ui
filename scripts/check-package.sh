#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

out="${1:-dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
package="$(npm pack --ignore-scripts --pack-destination "$out" --json | node -pe 'Object.values(JSON.parse(require("node:fs").readFileSync(0)))[0].filename')"
tarball="$out/$package"

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
tar -tzf "$tarball" | LC_ALL=C sort > "$scratch/actual"
diff -u - "$scratch/actual" <<'EOF'
package/CHANGELOG.md
package/LICENSE
package/README.md
package/commands.mjs
package/index.mjs
package/package.json
package/self-test-controls.mjs
package/self-test.mjs
package/transcript.mjs
EOF

for mode in include omit; do
  mkdir "$scratch/$mode"
  (
    cd "$scratch/$mode"
    printf '%s\n' '{"private":true}' > package.json
    npm install --ignore-scripts --no-audit --no-fund "--$mode=optional" "$tarball"
    node --input-type=module -e 'import { runDurableChat } from "@rwjblue/pi-durable-ui"; if (typeof runDurableChat !== "function") process.exit(1)'
    if [[ "$mode" == include ]]; then
      npm exec --package="$tarball" -- pi-durable-ui-self-test --help
    fi
  )
done
printf 'Checked %s\n' "$tarball"
