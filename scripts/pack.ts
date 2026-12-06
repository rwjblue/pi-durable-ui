import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [destination, ...extra] = process.argv.slice(2);
const npm = process.env.npm_execpath;
assert.ok(npm && destination && extra.length === 0, "Run npm run pack:release -- <output directory>");
const out = resolve(destination);
const root = resolve(import.meta.dirname, "..");
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const stage = mkdtempSync(join(tmpdir(), "pi-durable-ui-stage-"));
type SourceManifest = {
  private: boolean; devDependencies: object; scripts: object;
  exports: string; bin: Record<string, string>; files: string[];
} & Record<string, unknown>;
const emitted = (path: string) => path.replace(/\.ts$/, ".js");

try {
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.pack.json", "--outDir", stage],
    { cwd: root, stdio: ["ignore", 2, 2] });
  const { private: sourceOnly, devDependencies: _, scripts: _scripts, exports, bin, files, ...manifest } =
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as SourceManifest;
  assert.ok(sourceOnly);
  for (const file of [...files.filter(file => !file.endsWith(".ts")), "LICENSE"]) {
    copyFileSync(join(root, file), join(stage, file));
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify({
    ...manifest,
    exports: { types: exports.replace(/\.ts$/, ".d.ts"), default: emitted(exports) },
    bin: Object.fromEntries(Object.entries(bin).map(([name, path]) => [name, emitted(path)])),
    files: [...files.map(emitted), "index.d.ts", "adapter.d.ts"],
  }, null, 2) + "\n");
  mkdirSync(out, { recursive: true });
  // Stdout is the existing npm pack JSON contract; emit diagnostics only to stderr.
  execFileSync(process.execPath, [npm, "pack", "--ignore-scripts", "--json", "--pack-destination", out, stage],
    { cwd: root, stdio: "inherit" });
} finally {
  rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
}
