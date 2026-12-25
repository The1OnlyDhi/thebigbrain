/** Unit tests for project detection */

import { describe, it, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { detectProject, slugifyGitRemote, slugify } from "../../src/project-detection/index.js";
import { join } from "path";
import { tmpdir } from "os";
import { mkdirSync, rmSync } from "fs";

describe("project-detection", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(tmpdir(), `thebigbrain-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    try { rmSync(testDir, { recursive: true }); } catch {}
  });

  describe("slugify", () => {
    it("converts to lowercase", () => {
      assert.strictEqual(slugify("MyProject"), "myproject");
    });

    it("replaces special chars with dashes", () => {
      assert.strictEqual(slugify("My Project!"), "my-project");
    });

    it("handles multiple separators", () => {
      assert.strictEqual(slugify("My--Project___Name"), "my-project-name");
    });

    it("trims leading/trailing dashes", () => {
      assert.strictEqual(slugify("---My Project---"), "my-project");
    });

    it("truncates long strings", () => {
      const long = "a".repeat(60);
      assert.ok(slugify(long).length <= 50);
    });
  });

  describe("slugifyGitRemote", () => {
    it("handles HTTPS GitHub", () => {
      assert.strictEqual(slugifyGitRemote("https://github.com/owner/repo.git"), "owner-repo");
    });

    it("handles SSH GitHub", () => {
      assert.strictEqual(slugifyGitRemote("git@github.com:owner/repo.git"), "owner-repo");
    });

    it("handles GitLab", () => {
      assert.strictEqual(slugifyGitRemote("https://gitlab.com/group/subgroup/repo.git"), "group-subgroup-repo");
    });

    it("handles no .git suffix", () => {
      assert.strictEqual(slugifyGitRemote("git@github.com:owner/repo"), "owner-repo");
    });
  });

  describe("detectProject", () => {
    it("falls back to folder name when no git", () => {
      const project = detectProject(testDir);
      assert.ok(project.slug.length > 0);
      assert.strictEqual(project.rootPath, testDir);
    });
  });
});