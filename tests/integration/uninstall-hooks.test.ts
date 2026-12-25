import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { parse } from "jsonc-parser";
import { uninstallHooks } from "../../src/cli/uninstall-hooks.js";

it("removes only the targeted OpenCode plugin and preserves unrelated config", async t => {
  const root = mkdtempSync(join(tmpdir(), "brain-uninstall-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "opencode.jsonc");
  const plugin = join(root, "dist", "hooks");
  const memory = join(root, "memory.md");
  writeFileSync(memory, "keep me");
  writeFileSync(config, `{
  // Keep this comment
  "plugins": ["./dist/hooks", {"package": "./dist/hooks"}, "another-plugin",],
  "model": "example/model",
}`);
  assert.equal(await uninstallHooks(config, plugin), 2);
  const output = readFileSync(config, "utf8");
  assert.match(output, /Keep this comment/);
  assert.deepEqual(parse(output, [], { allowTrailingComma: true }), {
    plugins: ["another-plugin"], model: "example/model",
  });
  assert.equal(await uninstallHooks(config, plugin), 0);
  assert.equal(readFileSync(config, "utf8"), output);
  assert.equal(readFileSync(memory, "utf8"), "keep me");
});
