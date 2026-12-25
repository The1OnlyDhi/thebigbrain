import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

it("diagnoses clean and broken installations from the CLI", t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-doctor-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const memory = join(root, "missing", "memory");
  const config = join(root, "brain.json");
  const project = join(root, "project");
  const hooks = join(project, "dist", "hooks");
  mkdirSync(hooks, { recursive: true });
  const entry = join(hooks, "server.js");
  const opencode = join(project, "opencode.jsonc");
  writeFileSync(opencode, '{\n // Installed locally\n "plugins": [{"package":"./dist/hooks"},],\n}');
  const originalConfig = JSON.stringify({ storage: { rootPath: memory } });
  writeFileSync(config, originalConfig);
  const env = { ...process.env, XDG_CONFIG_HOME: join(root, "config"), THEBIGBRAIN_CONFIG: config };
  for (const name of ["THEBIGBRAIN_STORAGE_ROOT", "THEBIGBRAIN_HOOKS_ENABLED", "THEBIGBRAIN_LLM_PROVIDER"]) {
    delete env[name];
  }
  const cli = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
  const doctor = () => spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), cli, "doctor"], {
    cwd: project, env, encoding: "utf8",
  });

  const missingBuild = doctor();
  assert.equal(missingBuild.status, 1);
  assert.match(missingBuild.stderr, /Configured entrypoint is missing or unreadable/);

  writeFileSync(entry, "export default {};");
  const clean = doctor();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /Storage is not initialized; writable ancestor/);
  assert.match(clean.stdout, /OpenCode hook entrypoint found/);
  assert.equal(existsSync(memory), false);
  assert.equal(readFileSync(config, "utf8"), originalConfig);

  mkdirSync(memory, { recursive: true });
  writeFileSync(join(memory, "sessions"), "I'm a file, not a directory.");
  const brokenStorage = doctor();
  assert.equal(brokenStorage.status, 1);
  assert.match(brokenStorage.stderr, /Storage: Expected a directory/);

  writeFileSync(config, "{");
  const brokenConfig = doctor();
  assert.equal(brokenConfig.status, 1);
  assert.match(brokenConfig.stderr, /Cannot read a JSON configuration object/);
});
