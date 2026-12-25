import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

function createGitRepo(dir: string, remoteUrl: string): void {
  const gitDir = join(dir, ".git");
  mkdirSync(join(gitDir, "refs", "heads"), { recursive: true });
  mkdirSync(join(gitDir, "objects"), { recursive: true });
  writeFileSync(join(gitDir, "config"), `[core]
	repositoryformatversion = 0
	filemode = false
	bare = false
	logallrefupdates = true
	symlinks = false
	ignorecase = true
[remote "origin"]
	url = ${remoteUrl}
	fetch = +refs/heads/*:refs/remotes/origin/*
`);
  writeFileSync(join(gitDir, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(gitDir, "refs", "heads", "main"), "0000000000000000000000000000000000000000\n");
}

it("migrates only provable legacy memory and leaves ambiguous files untouched until explicit mapping", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-legacy-migration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, "config.json");
  const storageRoot = join(root, "memory");
  writeFileSync(configPath, JSON.stringify({
    storage: { rootPath: storageRoot },
    extraction: { enabled: false },
    privacy: { enabled: true },
    hooks: { enabled: true },
  }));
  process.env.THEBIGBRAIN_CONFIG = configPath;
  process.env.THEBIGBRAIN_STORAGE_ROOT = storageRoot;
  for (const name of [
    "THEBIGBRAIN_EXTRACTION_ENABLED",
    "THEBIGBRAIN_PRIVACY_ENABLED",
    "THEBIGBRAIN_HOOKS_ENABLED",
  ]) {
    delete process.env[name];
  }

  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const { detectProject, projectIdentityHash } = await import("../../src/project-detection/index.js");
  const { storage } = await import("../../src/storage/index.js");

  const projectsRoot = join(storageRoot, "projects");
  const legacyFiles = (content: string, note = "- Legacy ambiguous note\n") => ({
    "context.md": content,
    "remembered.md": note,
    "sessions.md": "# Session Log\n\n<!-- session:legacy-session -->\n",
  });
  const writeLegacy = (legacySlug: string, files: Record<string, string>) => {
    const dir = join(projectsRoot, legacySlug);
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };
  const readFiles = (dir: string, names: string[]) =>
    Object.fromEntries(names.map(name => [name, readFileSync(join(dir, name), "utf8")]));
  const names = ["context.md", "remembered.md", "sessions.md"];

  const repoA = join(root, "alpha");
  const repoB = join(root, "beta");
  mkdirSync(repoA, { recursive: true });
  mkdirSync(repoB, { recursive: true });
  createGitRepo(repoA, "https://github.com/acme-tools/app.git");
  createGitRepo(repoB, "https://github.com/acme/tools-app.git");
  const projectA = detectProject(repoA);
  const projectB = detectProject(repoB);
  assert.equal(projectA.slug, projectB.slug);

  const ambiguousDir = writeLegacy(projectA.slug, legacyFiles(`---
name: Legacy
decisions: []
gotchas: []
conventions: []
sessionIndex: []
---
Legacy ambiguous memory CODEX-OMEGA.
`));
  const ambiguousBefore = readFiles(ambiguousDir, names);

  // Ambiguous legacy memory is never auto-injected for either colliding project.
  assert.doesNotMatch((await handleSessionStart(repoA)).systemPromptAddition, /CODEX-OMEGA|Legacy ambiguous note/);
  assert.doesNotMatch((await handleSessionStart(repoB)).systemPromptAddition, /CODEX-OMEGA|Legacy ambiguous note/);
  assert.equal(existsSync(join(projectsRoot, projectA.id)), false);
  assert.equal(existsSync(join(projectsRoot, projectB.id)), false);
  assert.deepEqual(readFiles(ambiguousDir, names), ambiguousBefore);

  const migrated = await storage.migrateLegacyProject(projectA, projectA.slug);
  assert.deepEqual(migrated, {
    status: "migrated",
    legacySlug: projectA.slug,
    projectId: projectA.id,
  });
  const targetA = join(projectsRoot, projectA.id);
  assert.deepEqual(readFiles(targetA, names), ambiguousBefore);
  const record = JSON.parse(readFileSync(join(targetA, "project.json"), "utf8"));
  assert.equal(record.id, projectA.id);
  assert.equal(record.identityHash, projectIdentityHash(projectA.identity));
  assert.equal(record.migration.fromLegacySlug, projectA.slug);
  assert.deepEqual(readFiles(ambiguousDir, names), ambiguousBefore);

  // Explicit mapping is rerunnable and does not overwrite target memory.
  assert.deepEqual(await storage.migrateLegacyProject(projectA, projectA.slug), {
    status: "already-migrated",
    legacySlug: projectA.slug,
    projectId: projectA.id,
  });
  assert.deepEqual(await storage.prepareProject(projectA), { status: "ready" });
  storage.appendProjectNote(projectA.id, "New alpha note");
  assert.deepEqual(await storage.migrateLegacyProject(projectA, projectA.slug), {
    status: "already-migrated",
    legacySlug: projectA.slug,
    projectId: projectA.id,
  });
  assert.match(storage.readProjectNotes(projectA.id), /Legacy ambiguous note/);
  assert.match(storage.readProjectNotes(projectA.id), /New alpha note/);
  assert.doesNotMatch(readFileSync(join(ambiguousDir, "remembered.md"), "utf8"), /New alpha note/);
  assert.deepEqual(readFiles(ambiguousDir, names), ambiguousBefore);

  // The legacy directory cannot be attached to another project or injected there.
  await assert.rejects(storage.migrateLegacyProject(projectB, projectA.slug), /already mapped/i);
  assert.equal(existsSync(join(projectsRoot, projectB.id)), false);
  assert.doesNotMatch((await handleSessionStart(repoB)).systemPromptAddition, /CODEX-OMEGA|Legacy ambiguous note|New alpha note/);
  const recalledA = (await handleSessionStart(repoA)).systemPromptAddition;
  assert.match(recalledA, /CODEX-OMEGA/);
  assert.match(recalledA, /Legacy ambiguous note/);
  assert.match(recalledA, /New alpha note/);
  assert.deepEqual(readFiles(ambiguousDir, names), ambiguousBefore);

  // Provenance metadata matching the current identity migrates automatically,
  // while the same legacy slug for a different host is not claimed.
  const repoC = join(root, "proven-c");
  const repoD = join(root, "proven-d");
  mkdirSync(repoC, { recursive: true });
  mkdirSync(repoD, { recursive: true });
  createGitRepo(repoC, "https://github.com/proven/two.git");
  createGitRepo(repoD, "https://gitlab.com/proven/two.git");
  const projectC = detectProject(repoC);
  const projectD = detectProject(repoD);
  assert.equal(projectC.slug, "proven-two");
  assert.equal(projectD.slug, "proven-two");
  const provenDir = writeLegacy(projectC.slug, legacyFiles(`---
identityHash: ${projectIdentityHash(projectC.identity)}
decisions: []
gotchas: []
conventions: []
sessionIndex: []
---
Proven legacy memory PROVEN-MATCH.
`, "- Proven legacy note\n"));
  const provenBefore = readFiles(provenDir, names);

  assert.deepEqual(await storage.prepareProject(projectD), { status: "ready" });
  assert.equal(existsSync(join(projectsRoot, projectD.id)), false);
  assert.doesNotMatch((await handleSessionStart(repoD)).systemPromptAddition, /PROVEN-MATCH|Proven legacy note/);
  assert.deepEqual(readFiles(provenDir, names), provenBefore);

  assert.deepEqual(await storage.prepareProject(projectC), {
    status: "migrated",
    legacySlug: projectC.slug,
  });
  assert.deepEqual(readFiles(join(projectsRoot, projectC.id), names), provenBefore);
  assert.deepEqual(await storage.prepareProject(projectC), { status: "ready" });
  const recalledC = (await handleSessionStart(repoC)).systemPromptAddition;
  assert.match(recalledC, /PROVEN-MATCH/);
  assert.match(recalledC, /Proven legacy note/);
  assert.doesNotMatch((await handleSessionStart(repoD)).systemPromptAddition, /PROVEN-MATCH/);
  assert.deepEqual(readFiles(provenDir, names), provenBefore);

  // Existing new-format memory is never overwritten by a legacy migration.
  const repoE = join(root, "existing-e");
  mkdirSync(repoE, { recursive: true });
  createGitRepo(repoE, "https://github.com/existing/project-e.git");
  const projectE = detectProject(repoE);
  const legacyEName = "legacy-e";
  const legacyEDir = writeLegacy(legacyEName, legacyFiles(`---
name: Legacy E
---
Legacy E memory SHOULD-NOT-OVERWRITE.
`, "- Legacy E note\n"));
  const legacyEBefore = readFiles(legacyEDir, names);
  await storage.updateProjectContext(projectE.id, { context: "Existing E memory STAYS-HERE." });
  assert.deepEqual(await storage.prepareProject(projectE), { status: "ready" });
  await assert.rejects(storage.migrateLegacyProject(projectE, legacyEName), /refusing to overwrite/i);
  assert.match((await storage.readProjectContext(projectE.id))?.context ?? "", /STAYS-HERE/);
  assert.doesNotMatch((await storage.readProjectContext(projectE.id))?.context ?? "", /SHOULD-NOT-OVERWRITE/);
  assert.doesNotMatch((await handleSessionStart(repoE)).systemPromptAddition, /SHOULD-NOT-OVERWRITE/);
  assert.deepEqual(readFiles(legacyEDir, names), legacyEBefore);
});
