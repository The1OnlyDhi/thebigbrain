/** Integration tests for project detection across multiple repo types */

import { describe, it, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { detectProject, normalizeGitRemote, slugifyGitRemote, slugify } from "../../src/project-detection/index.js";
import { join } from "path";
import { tmpdir } from "os";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { execSync } from "child_process";

describe("project-detection integration", () => {
  let testBaseDir: string;

  beforeEach(() => {
    testBaseDir = join(tmpdir(), `thebigbrain-integration-${Date.now()}`);
    mkdirSync(testBaseDir, { recursive: true });
  });

  afterEach(() => {
    try { rmSync(testBaseDir, { recursive: true, force: true }); } catch {}
  });

  function createGitRepo(dir: string, remoteUrl?: string): void {
    const gitDir = join(dir, ".git");
    mkdirSync(gitDir, { recursive: true });
    
    // Create minimal git config
    let config = `[core]
	repositoryformatversion = 0
	filemode = false
	bare = false
	logallrefupdates = true
	symlinks = false
	ignorecase = true
`;
    if (remoteUrl) {
      config += `
[remote "origin"]
	url = ${remoteUrl}
	fetch = +refs/heads/*:refs/remotes/origin/*
`;
    }
    writeFileSync(join(gitDir, "config"), config);
    
    // Create HEAD
    writeFileSync(join(gitDir, "HEAD"), "ref: refs/heads/main\n");
    
    // Create refs
    mkdirSync(join(gitDir, "refs", "heads"), { recursive: true });
    writeFileSync(join(gitDir, "refs", "heads", "main"), "0000000000000000000000000000000000000000\n");
    
    // Create objects dir
    mkdirSync(join(gitDir, "objects"), { recursive: true });
    
    if (remoteUrl) {
      writeFileSync(join(dir, "README.md"), "# Test Repo");
    }
  }

  describe("GitHub repositories", () => {
    it("detects HTTPS GitHub remote", () => {
      const repoDir = join(testBaseDir, "github-https");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://github.com/owner/repo.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "owner-repo");
      assert.strictEqual(project.gitRemote, "https://github.com/owner/repo.git");
    });

    it("detects SSH GitHub remote", () => {
      const repoDir = join(testBaseDir, "github-ssh");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "git@github.com:owner/repo.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "owner-repo");
      assert.strictEqual(project.gitRemote, "git@github.com:owner/repo.git");
    });

    it("detects GitHub remote without .git suffix", () => {
      const repoDir = join(testBaseDir, "github-no-suffix");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "git@github.com:owner/repo");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "owner-repo");
    });

    it("detects GitHub with organization and repo", () => {
      const repoDir = join(testBaseDir, "github-org");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://github.com/my-org/my-repo.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "my-org-my-repo");
    });
  });

  describe("GitLab repositories", () => {
    it("detects HTTPS GitLab remote", () => {
      const repoDir = join(testBaseDir, "gitlab-https");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://gitlab.com/group/project.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "group-project");
    });

    it("detects GitLab with subgroups", () => {
      const repoDir = join(testBaseDir, "gitlab-subgroup");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://gitlab.com/group/subgroup/project.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "group-subgroup-project");
    });

    it("detects SSH GitLab remote", () => {
      const repoDir = join(testBaseDir, "gitlab-ssh");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "git@gitlab.com:group/project.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "group-project");
    });
  });

  describe("Other git hosts", () => {
    it("detects Bitbucket HTTPS remote", () => {
      const repoDir = join(testBaseDir, "bitbucket");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://bitbucket.org/owner/repo.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "owner-repo");
    });

    it("detects Azure DevOps remote", () => {
      const repoDir = join(testBaseDir, "azure");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "https://dev.azure.com/org/project/_git/repo.git");
      
      const project = detectProject(repoDir);
      // _ becomes - after slugify
      assert.strictEqual(project.slug, "org-project-git-repo");
    });

    it("detects generic SSH remote", () => {
      const repoDir = join(testBaseDir, "generic-ssh");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir, "git@myserver.com:team/project.git");
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "team-project");
    });
  });

  describe("Local repositories (no remote)", () => {
    it("falls back to folder name for local repo", () => {
      const repoDir = join(testBaseDir, "my-local-project");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir);
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "my-local-project");
      assert.strictEqual(project.gitRemote, undefined);
    });

    it("falls back to folder name for non-git directory", () => {
      const dir = join(testBaseDir, "not-a-git-repo");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), '{"name": "test"}');
      
      const project = detectProject(dir);
      assert.strictEqual(project.slug, "not-a-git-repo");
      assert.strictEqual(project.gitRemote, undefined);
    });

    it("handles special characters in folder name", () => {
      const repoDir = join(testBaseDir, "My_Project-Name.Test");
      mkdirSync(repoDir, { recursive: true });
      createGitRepo(repoDir);
      
      const project = detectProject(repoDir);
      assert.strictEqual(project.slug, "my-project-name-test");
    });
  });

  describe("slugifyGitRemote edge cases", () => {
    it("handles URLs with port numbers", () => {
      const slug = slugifyGitRemote("ssh://git@myserver.com:2222/owner/repo.git");
      assert.strictEqual(slug, "owner-repo");
    });

    it("handles URLs with user info", () => {
      const slug = slugifyGitRemote("https://user:pass@github.com/owner/repo.git");
      assert.strictEqual(slug, "owner-repo");
    });

    it("handles multiple slashes in path", () => {
      const slug = slugifyGitRemote("https://github.com/owner/repo/sub/path.git");
      assert.strictEqual(slug, "owner-repo-sub-path");
    });
  });

  describe("stable project identity", () => {
    it("keeps readable slug compatibility while separating identical slugs on different remotes", () => {
      const first = join(testBaseDir, "first");
      const second = join(testBaseDir, "second");
      mkdirSync(first, { recursive: true });
      mkdirSync(second, { recursive: true });
      createGitRepo(first, "https://github.com/acme-tools/app.git");
      createGitRepo(second, "https://github.com/acme/tools-app.git");

      const a = detectProject(first);
      const b = detectProject(second);
      assert.equal(a.slug, "acme-tools-app");
      assert.equal(b.slug, "acme-tools-app");
      assert.notEqual(a.identity, b.identity);
      assert.notEqual(a.id, b.id);
      assert.match(a.id, /^acme-tools-app-[a-f0-9]{16}$/);
    });

    it("treats HTTPS, SSH, and SCP forms of the same host and namespace as one identity", () => {
      const forms = [
        "https://github.com/Owner/Repo.git",
        "https://user:token@github.com/Owner/Repo.git",
        "git@github.com:Owner/Repo.git",
        "ssh://git@github.com/Owner/Repo.git",
      ];
      const normalized = forms.map(remote => normalizeGitRemote(remote));
      assert.deepEqual(normalized, Array(4).fill("github.com/Owner/Repo"));
    });

    it("distinguishes host, port, case-sensitive path, and namespace boundaries", () => {
      assert.notEqual(
        normalizeGitRemote("https://github.com/owner/repo.git"),
        normalizeGitRemote("https://gitlab.com/owner/repo.git")
      );
      assert.notEqual(
        normalizeGitRemote("https://github.com:8443/owner/repo.git"),
        normalizeGitRemote("https://github.com/owner/repo.git")
      );
      assert.notEqual(
        normalizeGitRemote("https://github.com/Owner/repo.git"),
        normalizeGitRemote("https://github.com/owner/repo.git")
      );
      assert.notEqual(
        normalizeGitRemote("https://github.com/a-b/c.git"),
        normalizeGitRemote("https://github.com/a/b-c.git")
      );
    });

    it("uses canonical root paths for projects without a remote", () => {
      const first = join(testBaseDir, "one", "shared-name");
      const second = join(testBaseDir, "two", "shared-name");
      mkdirSync(first, { recursive: true });
      mkdirSync(second, { recursive: true });

      const a = detectProject(first);
      const b = detectProject(second);
      assert.equal(a.slug, "shared-name");
      assert.equal(b.slug, "shared-name");
      assert.match(a.identity, /^path:/);
      assert.notEqual(a.identity, b.identity);
      assert.notEqual(a.id, b.id);
      assert.equal(detectProject(join(first, ".", "nested", "..")).id, a.id);
    });
  });

  describe("slugify function", () => {
    it("handles unicode characters (replaces non-ascii with dashes)", () => {
      // Current implementation replaces non-alphanumeric with dashes
      const result = slugify("Projet-Français");
      // "ç" becomes "-", so "Projet-Français" -> "projet-fran-ais"
      assert.ok(result.startsWith("projet-fran"));
      assert.strictEqual(slugify("项目"), "");
    });

    it("handles empty and whitespace-only strings", () => {
      assert.strictEqual(slugify(""), "");
      assert.strictEqual(slugify("   "), "");
      assert.strictEqual(slugify("---"), "");
    });

    it("truncates at 50 characters", () => {
      const long = "a".repeat(60);
      assert.strictEqual(slugify(long).length, 50);
    });
  });
});