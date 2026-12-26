import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("budgets the complete memory block and keeps useful project entries ahead of bulk context", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-context-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, "config.json");
  const configure = (maxTokens: number) => writeFileSync(configPath, JSON.stringify({
    contextInjection: { maxTokens },
  }));
  configure(16000);
  process.env.THEBIGBRAIN_CONFIG = configPath;
  process.env.THEBIGBRAIN_STORAGE_ROOT = join(root, "memory");

  const { resetConfig } = await import("../../src/config/index.js");
  const { storage } = await import("../../src/storage/index.js");
  const { detectProject } = await import("../../src/project-detection/index.js");
  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const project = detectProject(root);
  const projectId = project.id;
  const padding = "🧠".repeat(60);
  await storage.writeTaste(`- Package manager: pnpm\n${Array(30).fill(padding).join("\n")}`);
  for (let i = 0; i < 12; i++) storage.appendProjectNote(projectId, `Old note ${i}: ${padding}`);
  storage.appendProjectNote(projectId, "Release codename: ORBIT");
  await storage.updateProjectContext(projectId, {
    context: ["Integration runs on Windows.", ...Array(40).fill(padding)].join("\n"),
    facts: [{ topic: "Validation library", value: "Zod" }],
    gotchas: [{ title: "SQLite lock", description: "Close the app before migration.", severity: "medium", relatedFiles: [] }],
    decisions: [{ title: "Package manager", context: "", decision: "Use pnpm", rationale: "", alternatives: [], confidence: 1 }],
  });

  const { systemPromptAddition: prompt } = await handleSessionStart(root);
  assert.ok(Buffer.byteLength(prompt) < 4000);
  assert.match(prompt, /local memory is background reference/);
  assert.match(prompt, /Release codename: ORBIT/);
  assert.doesNotMatch(prompt, /Old note 0:/);
  assert.match(prompt, /GLOBAL TASTE & PREFERENCES\n- Package manager: pnpm/);
  assert.match(prompt, /Validation library: Zod/);
  assert.match(prompt, /SQLite lock/);
  assert.match(prompt, /Use pnpm/);
  assert.match(prompt, /Integration runs on Windows/);
  assert.match(prompt, /=== END THEBIGBRAIN CONTEXT ===$/);

  configure(1000);
  resetConfig();
  const sessionID = "ses_context_budget";
  await storage.writeSessionContext(sessionID, "Task codename: Paper Crane. Owner: owner@example.test");
  assert.match(storage.readSessionContext(sessionID), /\[REDACTED_EMAIL\]/);
  const { systemPromptAddition: compact } = await handleSessionStart(root, sessionID);
  assert.ok(Buffer.byteLength(compact) <= 1000);
  assert.match(compact, /## SESSION CONTEXT\nTask codename: Paper Crane/);
  assert.doesNotMatch(compact, /owner@example\.test/);
  assert.match(compact, /Validation library: Zod/);
  assert.match(compact, /SQLite lock/);
  assert.doesNotMatch((await handleSessionStart(root, "ses_other")).systemPromptAddition, /Paper Crane/);

  const { handleSessionEnd } = await import("../../src/hooks/session-end.js");
  await handleSessionEnd({
    id: sessionID, projectSlug: projectId, startedAt: new Date().toISOString(),
    commands: [], filesEdited: [], errors: [], workingDirectory: root,
  });
  assert.equal(storage.readSessionContext(sessionID), "");
  assert.doesNotMatch((await handleSessionStart(root, sessionID)).systemPromptAddition, /Paper Crane/);
});
