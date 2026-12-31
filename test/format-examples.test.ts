import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

test("format-examples keeps dollar patterns literal and leaves formatted files untouched", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "format-examples-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const entries = join(cwd, "src/content/entries");
  mkdirSync(entries, { recursive: true });
  const path = join(entries, "price.yaml");
  const text = "Costs $$, $&, $' and $`";
  const header = "# Keep this comment\nexamples:\n  - code: |\n";
  writeFileSync(path, header + `      <p>\n        ${text}\n      </p>\n`);
  const run = () => execFileSync(process.execPath, [resolve("scripts/format-examples.ts")], { cwd });

  run();
  assert.equal(readFileSync(path, "utf8"), header + `      <p>${text}</p>\n`);

  // Backdate the file so the check also catches writes on coarse file systems.
  utimesSync(path, 1, 1);
  const before = statSync(path).mtimeMs;
  run();
  assert.equal(statSync(path).mtimeMs, before);
});
