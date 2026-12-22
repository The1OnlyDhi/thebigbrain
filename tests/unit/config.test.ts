/** Unit tests for config loading */

import { describe, it, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { loadConfig, resetConfig, getConfig, resolveStoragePath } from "../../src/config/index.js";
import { join } from "path";
import { tmpdir } from "os";
import { writeFileSync, mkdirSync, rmSync } from "fs";

describe("config", () => {
  let testDir: string;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetConfig();
    testDir = join(tmpdir(), `thebigbrain-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    resetConfig();
    process.env = originalEnv;
    try { rmSync(testDir, { recursive: true }); } catch {}
  });

  it("loads default config", () => {
    const config = loadConfig();
    assert.ok(config.version === 1);
    assert.ok(config.storage.rootPath);
    assert.ok(config.llm.provider === "google");
    assert.ok(config.privacy.enabled === true);
  });

  it("resolves tilde in storage path", () => {
    const config = loadConfig();
    const resolved = resolveStoragePath(config.storage.rootPath);
    assert.ok(!resolved.startsWith("~"));
    assert.ok(resolved.includes(".opencode-brain"));
  });

  it("merges user config from file", () => {
    const userConfig = {
      storage: { rootPath: "~/custom-brain" },
      llm: { model: "custom-model" },
    };
    const configPath = join(testDir, "custom.json");
    writeFileSync(configPath, JSON.stringify(userConfig));

    const config = loadConfig(configPath);
    assert.ok(config.storage.rootPath === "~/custom-brain");
    assert.ok(config.llm.model === "custom-model");
    // Other values should remain from default
    assert.ok(config.llm.provider === "google");
  });

  it("applies environment overrides", () => {
    process.env.THEBIGBRAIN_LLM_PROVIDER = "openai";
    process.env.THEBIGBRAIN_LLM_MODEL = "gpt-4o-mini";

    const config = loadConfig();
    assert.ok(config.llm.provider === "openai");
    assert.ok(config.llm.model === "gpt-4o-mini");
  });

  it("validates config schema", () => {
    const invalidConfig = {
      version: "not-a-number",
      storage: { rootPath: "~", maxSessionLogs: "invalid", maxSessionAgeDays: 10 },
    };
    const configPath = join(testDir, "invalid.json");
    writeFileSync(configPath, JSON.stringify(invalidConfig));

    assert.throws(() => loadConfig(configPath), /Invalid configuration/);
  });

  it("getConfig returns cached config", () => {
    const config1 = loadConfig();
    const config2 = getConfig();
    assert.strictEqual(config1, config2);
  });
});