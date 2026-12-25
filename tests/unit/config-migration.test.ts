/** Unit tests for config validation and migration */

import { describe, it, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { loadConfig, resetConfig } from "../../src/config/index.js";
import { migrateConfig, needsMigration, getCurrentVersion, checkAndMigrateUserConfigs } from "../../src/config/migration.js";
import { join } from "path";
import { tmpdir } from "os";
import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "fs";

describe("config migration", () => {
  let testDir: string;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetConfig();
    testDir = join(tmpdir(), `thebigbrain-migration-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    resetConfig();
    process.env = originalEnv;
    try { rmSync(testDir, { recursive: true, force: true }); } catch {}
  });

  describe("getCurrentVersion", () => {
    it("returns current version", () => {
      assert.strictEqual(getCurrentVersion(), 1);
    });
  });

  describe("needsMigration", () => {
    it("returns false for current version", () => {
      assert.strictEqual(needsMigration({ version: 1 }), false);
    });

    it("returns true for older version", () => {
      assert.strictEqual(needsMigration({ version: 0 }), true);
    });

    it("returns true for missing version", () => {
      assert.strictEqual(needsMigration({}), true);
    });

    it("returns true for future version", () => {
      assert.strictEqual(needsMigration({ version: 2 }), true);
    });
  });

  describe("migrateConfig", () => {
    it("returns config as-is for current version", () => {
      const config = { version: 1, storage: { rootPath: "~/.test", maxSessionLogs: 1000, maxSessionAgeDays: 365 } };
      const migrated = migrateConfig(config);
      assert.strictEqual(migrated.version, 1);
      assert.strictEqual(migrated.storage.rootPath, "~/.test");
    });

    it("adds version if missing", () => {
      const config = { storage: { rootPath: "~/.test", maxSessionLogs: 1000, maxSessionAgeDays: 365 } };
      const migrated = migrateConfig(config);
      assert.strictEqual(migrated.version, 1);
    });

    it("preserves all config fields", () => {
      const config = {
        version: 0,
        storage: { rootPath: "~/.custom", maxSessionLogs: 500, maxSessionAgeDays: 100 },
        privacy: { enabled: false, patterns: [], customPatterns: [] },
      };
      const migrated = migrateConfig(config);
      assert.strictEqual(migrated.version, 1);
      assert.strictEqual(migrated.storage.rootPath, "~/.custom");
      assert.strictEqual(migrated.storage.maxSessionLogs, 500);
      assert.strictEqual(migrated.privacy.enabled, false);
    });
  });

  describe("checkAndMigrateUserConfigs", () => {
    it("returns migrated=false when no config files exist", () => {
      process.env.THEBIGBRAIN_CONFIG = join(testDir, "nonexistent.json");
      const result = checkAndMigrateUserConfigs();
      assert.strictEqual(result.migrated, false);
      assert.strictEqual(result.paths.length, 0);
    });

    it("migrates config file with old version", () => {
      const configPath = join(testDir, "config.json");
      writeFileSync(configPath, JSON.stringify({ version: 0, storage: { rootPath: "~/.old" } }));
      process.env.THEBIGBRAIN_CONFIG = configPath;

      const result = checkAndMigrateUserConfigs();
      assert.strictEqual(result.migrated, true);
      assert.strictEqual(result.paths.length, 1);
      assert.strictEqual(result.paths[0], configPath);

      // Verify file was updated
      const content = JSON.parse(readFileSync(configPath, "utf-8"));
      assert.strictEqual(content.version, 1);
    });

    it("does not migrate current version config", () => {
      const configPath = join(testDir, "config.json");
      writeFileSync(configPath, JSON.stringify({ version: 1, storage: { rootPath: "~/.current" } }));
      process.env.THEBIGBRAIN_CONFIG = configPath;

      const result = checkAndMigrateUserConfigs();
      assert.strictEqual(result.migrated, false);
      assert.strictEqual(result.paths.length, 0);
    });
  });
});

describe("config validation with permissions", () => {
  let testDir: string;

  beforeEach(() => {
    resetConfig();
    testDir = join(tmpdir(), `thebigbrain-validation-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    resetConfig();
    try { rmSync(testDir, { recursive: true, force: true }); } catch {}
  });

  it("loadConfig runs migrations automatically", () => {
    const configPath = join(testDir, "old-config.json");
    writeFileSync(configPath, JSON.stringify({ version: 0, storage: { rootPath: "~/.migrated" } }));

    const config = loadConfig(configPath);
    assert.strictEqual(config.version, 1);
    assert.strictEqual(config.storage.rootPath, "~/.migrated");
  });

  it("loadConfig does not migrate current version", () => {
    const configPath = join(testDir, "current-config.json");
    writeFileSync(configPath, JSON.stringify({ version: 1, storage: { rootPath: "~/.current" } }));

    const config = loadConfig(configPath);
    assert.strictEqual(config.version, 1);
    assert.strictEqual(config.storage.rootPath, "~/.current");
  });
});