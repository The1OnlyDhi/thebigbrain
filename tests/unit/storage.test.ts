/** Unit tests for storage error handling and atomic writes */

import { describe, it, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { BrainStorage, writeFileAtomic, readFileSafe, mkdirSafe, StorageError } from "../../src/storage/index.js";
import { resetConfig } from "../../src/config/index.js";
import { join } from "path";
import { tmpdir } from "os";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "fs";

describe("storage", () => {
  let testDir: string;
  let storage: BrainStorage;

  beforeEach(() => {
    resetConfig();
    testDir = join(tmpdir(), `thebigbrain-storage-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
    // Override storage path for testing
    process.env.THEBIGBRAIN_STORAGE_ROOT = testDir;
    storage = new BrainStorage();
  });

  afterEach(() => {
    delete process.env.THEBIGBRAIN_STORAGE_ROOT;
    try { rmSync(testDir, { recursive: true, force: true }); } catch {}
  });

  describe("writeFileAtomic", () => {
    it("writes file atomically", async () => {
      const filePath = join(testDir, "atomic-test.txt");
      await writeFileAtomic(filePath, "hello atomic world");
      assert.ok(existsSync(filePath));
      const content = readFileSafe(filePath);
      assert.strictEqual(content, "hello atomic world");
    });

    it("overwrites existing file atomically", async () => {
      const filePath = join(testDir, "overwrite-test.txt");
      await writeFileAtomic(filePath, "version 1");
      await writeFileAtomic(filePath, "version 2");
      const content = readFileSafe(filePath);
      assert.strictEqual(content, "version 2");
    });

    it("creates parent directories if needed", async () => {
      const filePath = join(testDir, "nested", "deep", "file.txt");
      await writeFileAtomic(filePath, "nested content");
      assert.ok(existsSync(filePath));
      const content = readFileSafe(filePath);
      assert.strictEqual(content, "nested content");
    });
  });

  describe("readFileSafe", () => {
    it("reads existing file", () => {
      const filePath = join(testDir, "read-test.txt");
      writeFileSync(filePath, "read me");
      const content = readFileSafe(filePath);
      assert.strictEqual(content, "read me");
    });

    it("throws StorageError with NOT_FOUND code for missing file", () => {
      const filePath = join(testDir, "does-not-exist.txt");
      assert.throws(
        () => readFileSafe(filePath),
        (err: Error) => err instanceof StorageError && err.code === "NOT_FOUND"
      );
    });
  });

  describe("mkdirSafe", () => {
    it("creates directory", () => {
      const dirPath = join(testDir, "new-dir");
      mkdirSafe(dirPath);
      assert.ok(existsSync(dirPath));
    });

    it("does not throw for existing directory", () => {
      const dirPath = join(testDir, "existing-dir");
      mkdirSync(dirPath, { recursive: true });
      mkdirSafe(dirPath); // Should not throw
      assert.ok(existsSync(dirPath));
    });
  });

  describe("StorageError", () => {
    it("creates error with code and path", () => {
      const err = new StorageError("test message", "TEST_CODE", "/test/path");
      assert.strictEqual(err.message, "test message");
      assert.strictEqual(err.code, "TEST_CODE");
      assert.strictEqual(err.path, "/test/path");
      assert.strictEqual(err.name, "StorageError");
    });

    it("includes original error", () => {
      const original = new Error("original");
      const err = new StorageError("wrapped", "WRAP_CODE", "/path", original);
      assert.strictEqual(err.originalError, original);
    });
  });

  describe("BrainStorage integration", () => {
    it("reads and writes taste atomically", async () => {
      const taste = await storage.readTaste();
      assert.ok(taste.includes("Global Taste & Preferences"));
      
      const customTaste = taste.replace("pnpm", "npm");
      await storage.writeTaste(customTaste);
      
      const readBack = await storage.readTaste();
      assert.ok(readBack.includes("npm"));
      assert.ok(!readBack.includes("pnpm"));
    });

    it("creates project context with atomic write", async () => {
      const context = await storage.writeProjectContext({
        slug: "test-project",
        name: "Test Project",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "Test context content",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      
      const readBack = await storage.readProjectContext("test-project");
      assert.ok(readBack !== null);
      assert.strictEqual(readBack?.context, "Test context content");
    });

    it("updates project context atomically", async () => {
      await storage.writeProjectContext({
        slug: "update-test",
        name: "Update Test",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "Original",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      
      await storage.updateProjectContext("update-test", { context: "Updated" });
      
      const readBack = await storage.readProjectContext("update-test");
      assert.strictEqual(readBack?.context, "Updated");
    });

    it("writes and reads session atomically", async () => {
      const sessionMeta = {
        id: "test-session-123",
        projectSlug: "test-project",
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: 60000,
        commands: [{ command: "echo test", timestamp: new Date().toISOString() }],
        filesEdited: [],
        errors: [],
        workingDirectory: testDir,
      };
      
      await storage.writeSession(sessionMeta);
      const readBack = await storage.readSession("test-session-123");
      
      assert.ok(readBack !== null);
      assert.strictEqual(readBack?.id, "test-session-123");
      assert.strictEqual(readBack?.commands.length, 1);
    });

    it("appends session log entries without changing earlier entries", async () => {
      const startedAt = "2026-12-24T10:00:00.000Z";
      const first = {
        id: "session-one",
        projectSlug: "log-project",
        startedAt,
        endedAt: "2026-12-24T10:01:05.000Z",
        durationMs: 65000,
        commands: [{ command: "pnpm test", timestamp: startedAt, exitCode: 0 }],
        filesEdited: [{ path: "src/retention.ts", timestamp: startedAt, operation: "edit" as const }],
        errors: [],
        workingDirectory: ".",
      };

      assert.equal(await storage.appendSessionLog(first, {
        summary: "First session summary",
        decisions: [{
          title: "Draft retention",
          context: "",
          decision: "Keep drafts for seven days",
          rationale: "Support review",
          alternatives: [],
          confidence: 1,
        }],
      }), true);
      const afterFirst = storage.readSessionLog("log-project");
      assert.match(afterFirst, /^# Session Log/);
      assert.match(afterFirst, /<!-- session:session-one -->/);
      assert.match(afterFirst, /Keep drafts for seven days/);

      const second = {
        ...first,
        id: "session-two",
        endedAt: "2026-12-24T11:00:00.000Z",
        filesEdited: [],
      };
      assert.equal(await storage.appendSessionLog(second, { summary: "Second session summary" }), true);
      const afterSecond = storage.readSessionLog("log-project");
      assert.ok(afterSecond.startsWith(afterFirst), "earlier session entries must stay byte-identical");
      assert.ok(afterSecond.indexOf("session-one") < afterSecond.indexOf("session-two"));
      assert.match(afterSecond, /Second session summary/);
    });

    it("skips duplicate session log entries and rejects unsafe names", async () => {
      const meta = {
        id: "duplicate-session",
        projectSlug: "log-project",
        startedAt: new Date().toISOString(),
        commands: [],
        filesEdited: [],
        errors: [],
        workingDirectory: ".",
      };
      assert.equal(await storage.appendSessionLog(meta, { summary: "Original summary" }), true);
      const before = storage.readSessionLog("log-project");
      assert.equal(await storage.appendSessionLog(meta, { summary: "Replacement summary" }), false);
      assert.equal(storage.readSessionLog("log-project"), before);

      await assert.rejects(storage.appendSessionLog({ ...meta, id: "../escape" }), /Invalid session ID/);
      await assert.rejects(storage.appendSessionLog({ ...meta, projectSlug: "../escape" }), /Invalid project slug/);
      assert.throws(() => storage.readSessionLog("../escape"), /Invalid project slug/);
    });

    it("writes and reads extracted knowledge atomically", async () => {
      const knowledge = {
        sessionId: "test-session-456",
        projectSlug: "test-project",
        extractedAt: new Date().toISOString(),
        conventions: [],
        decisions: [],
        patterns: [],
        gotchas: [],
        tools: [],
        summary: "Test extraction",
      };
      
      await storage.writeExtractedKnowledge(knowledge);
      const readBack = await storage.readExtractedKnowledge("test-session-456");
      
      assert.ok(readBack !== null);
      assert.strictEqual(readBack?.summary, "Test extraction");
    });

    it("createProjectContext fails if project exists", async () => {
      await storage.createProjectContext({
        slug: "create-test",
        name: "Create Test",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "First",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      
      await assert.rejects(
        storage.createProjectContext({
          slug: "create-test",
          name: "Create Test 2",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          context: "Second",
          decisions: [],
          gotchas: [],
          conventions: [],
          sessionIndex: [],
        }),
        (err: Error) => err instanceof StorageError && err.code === "ALREADY_EXISTS"
      );
    });

    it("deleteProject removes project and returns true", async () => {
      await storage.writeProjectContext({
        slug: "delete-test",
        name: "Delete Test",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "To be deleted",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      
      const deleted = await storage.deleteProject("delete-test");
      assert.strictEqual(deleted, true);
      
      const readBack = await storage.readProjectContext("delete-test");
      assert.strictEqual(readBack, null);
    });

    it("deleteProject returns false for non-existent project", async () => {
      const deleted = await storage.deleteProject("non-existent-project");
      assert.strictEqual(deleted, false);
    });

    it("listProjects returns all project slugs", async () => {
      await storage.writeProjectContext({
        slug: "list-a",
        name: "List A",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "A",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      await storage.writeProjectContext({
        slug: "list-b",
        name: "List B",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "B",
        decisions: [],
        gotchas: [],
        conventions: [],
        sessionIndex: [],
      });
      
      const projects = await storage.listProjects();
      assert.ok(projects.includes("list-a"));
      assert.ok(projects.includes("list-b"));
    });

    it("getProjectSummary returns lightweight summary", async () => {
      await storage.writeProjectContext({
        slug: "summary-test",
        name: "Summary Test",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        context: "Test context",
        decisions: [{ title: "D1", context: "", decision: "", rationale: "", alternatives: [], confidence: 0.8 }],
        gotchas: [{ title: "G1", description: "", severity: "medium" }],
        conventions: [{ category: "testing", description: "", examples: [], confidence: 0.9 }],
        sessionIndex: [{ id: "s1", date: new Date().toISOString(), summary: "", durationMs: 0 }],
      });
      
      const summary = await storage.getProjectSummary("summary-test");
      assert.ok(summary !== null);
      assert.strictEqual(summary?.slug, "summary-test");
      assert.strictEqual(summary?.decisionsCount, 1);
      assert.strictEqual(summary?.gotchasCount, 1);
      assert.strictEqual(summary?.conventionsCount, 1);
      assert.strictEqual(summary?.sessionsCount, 1);
    });

    it("getProjectSummary returns null for non-existent project", async () => {
      const summary = await storage.getProjectSummary("non-existent");
      assert.strictEqual(summary, null);
    });
  });
});