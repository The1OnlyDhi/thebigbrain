import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "brain-validation-"));
const cli = process.env.BRAIN_OPENCODE_CLI || "opencode";
const model = process.env.BRAIN_OPENCODE_MODEL || "opencode/deepseek-v4.1-flash-free";
const plugin = fileURLToPath(new URL("../dist/hooks", import.meta.url)).replaceAll("\\", "/");
const config = join(root, "brain.json");
writeFileSync(config, JSON.stringify({
  privacy: { enabled: true },
  extraction: { enabled: true, ruleBased: true, llmBased: false },
}));
const memory = join(root, "memory");
const env = {
  ...process.env,
  THEBIGBRAIN_CONFIG: config,
  THEBIGBRAIN_STORAGE_ROOT: memory,
  THEBIGBRAIN_PRIVACY_ENABLED: "true",
  THEBIGBRAIN_EXTRACTION_ENABLED: "true",
  THEBIGBRAIN_HOOKS_ENABLED: "true",
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_DATA_HOME: join(root, "data"),
  XDG_STATE_HOME: join(root, "state"),
  XDG_CACHE_HOME: join(root, "cache"),
};
function project(name) {
  const path = join(root, name);
  mkdirSync(path);
  execFileSync("git", ["init", "-q"], { cwd: path });
  writeFileSync(join(path, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
  return path;
}

function chat(directory, text) {
  return execFileSync(cli, ["run", "--standalone", "--archived", "--model", model, text], {
    cwd: directory, env, encoding: "utf8", timeout: 120_000,
  });
}

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

try {
  const a = project("validation-a");
  const b = project("validation-b");
  const fakeKey = `AIza${"x".repeat(35)}`;
  chat(a, `Remember validation library: Zod\nRemember demo credential: ${fakeKey}\nReply only OK without using tools.`);
  const stored = readFileSync(join(memory, "projects", "validation-a", "context.md"), "utf8");
  assert.match(stored, /value: Zod/);
  assert.match(stored, /\[REDACTED_API_KEY\]/);

  const question = "Without tools, which validation library did this project choose? Answer only its name or UNKNOWN if no choice is in project memory.";
  assert.match(chat(a, question), /\bZod\b/i);
  const isolated = chat(b, question);
  assert.match(isolated, /\bUNKNOWN\b/i);
  assert.doesNotMatch(isolated, /\bZod\b/i);
  for (const path of files(memory)) {
    assert.ok(!readFileSync(path, "utf8").includes(fakeKey), "Unredacted fixture credential found in BigBrain storage");
  }
  console.log("OpenCode: captured Zod, recalled it in a fresh chat, project B answered UNKNOWN, and the fixture key was redacted.");

  process.env.THEBIGBRAIN_CONFIG = config;
  process.env.THEBIGBRAIN_STORAGE_ROOT = join(root, "load-memory");
  process.env.THEBIGBRAIN_PRIVACY_ENABLED = "true";
  process.env.THEBIGBRAIN_EXTRACTION_ENABLED = "true";
  process.env.THEBIGBRAIN_HOOKS_ENABLED = "true";
  const { captureChatSession } = await import("../dist/hooks/capture.js");
  const { handleSessionStart } = await import("../dist/hooks/session-start.js");
  const { storage } = await import("../dist/storage/index.js");
  const directories = Array.from({ length: 10 }, (_, index) => {
    const path = join(root, `load-${index}`);
    mkdirSync(path);
    return path;
  });
  for (const [i, directory] of directories.entries()) {
    for (let j = 0; j < 5; j++) {
      const saved = await captureChatSession({
        directory,
        session: {
          context: async () => [
            { type: "user", text: `Remember task ${j}: project-${i}-${j}` },
            { type: "assistant", content: [{ type: "text", text: "Got it." }] },
          ],
        },
      }, `ses_load_${i}_${j}`);
      assert.equal(saved, true);
    }
  }
  assert.equal((await storage.listSessions()).length, 50);
  assert.equal((await storage.listProjects()).length, 10);
  const bytes = files(process.env.THEBIGBRAIN_STORAGE_ROOT).reduce((total, path) => total + readFileSync(path).length, 0);
  assert.ok(bytes < 50_000_000);
  let slowest = 0;
  for (const [i, directory] of directories.entries()) {
    for (let j = 0; j < 5; j++) {
      const start = performance.now();
      const { systemPromptAddition } = await handleSessionStart(directory);
      slowest = Math.max(slowest, performance.now() - start);
      assert.match(systemPromptAddition, new RegExp(`project-${i}-${j}`));
    }
  }
  assert.ok(slowest < 500, `Injection exceeded 500 ms: ${slowest.toFixed(1)} ms`);
  console.log(`Load: 50 sessions / 10 projects, ${bytes} bytes, slowest of 50 injections ${slowest.toFixed(1)} ms.`);
} finally {
  rmSync(root, { force: true, recursive: true, maxRetries: 3 });
}
