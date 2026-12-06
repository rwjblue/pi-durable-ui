#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

out="${1:-dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
root="$PWD"
package="$(npm run --silent pack:release -- "$out" | node -pe 'Object.values(JSON.parse(require("node:fs").readFileSync(0)))[0].filename')"
tarball="$out/$package"

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
tar -tzf "$tarball" | LC_ALL=C sort > "$scratch/actual"
diff -u - "$scratch/actual" <<'EOF'
package/CHANGELOG.md
package/LICENSE
package/README.md
package/adapter.d.ts
package/adapter.js
package/commands.js
package/index.d.ts
package/index.js
package/package.json
package/self-test-controls.js
package/self-test.js
package/transcript.js
EOF

for mode in include omit; do
  mkdir "$scratch/$mode"
  (
    cd "$scratch/$mode"
    printf '%s\n' '{"private":true}' > package.json
    npm install --ignore-scripts --no-audit --no-fund "--$mode=optional" "$tarball"
    node --input-type=module -e 'import { runDurableChat } from "@rwjblue/pi-durable-ui"; if (typeof runDurableChat !== "function") process.exit(1)'
    if [[ "$mode" == include ]]; then
      npm exec --offline -- pi-durable-ui-self-test --help
    else
      printf '%s\n' \
        'import { runDurableChat, type DurableChatAdapter } from "@rwjblue/pi-durable-ui";' \
        'const adapter: DurableChatAdapter = { title: "Fixture", cwd: "/", read: cursor => ({ cursor, messages: [], partial: null, tools: [], label: "Ready", program: { state: "idle" } }), submit: () => "Sent." };' \
        'const detach: () => void = runDurableChat(adapter);' \
        '// @ts-expect-error: submit must be a function' \
        'runDurableChat({ ...adapter, submit: "no" });' > consumer.mts
      node "$root/node_modules/typescript/bin/tsc" --noEmit --strict --skipLibCheck --target ES2024 --module NodeNext consumer.mts
    fi
  )
done
printf 'Checked %s\n' "$tarball"
