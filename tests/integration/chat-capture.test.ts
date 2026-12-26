import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("captures a completed chat into project memory and appends the session log once", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-chat-capture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, "config.json");
  const storageRoot = join(root, "memory");
  writeFileSync(configPath, JSON.stringify({
    storage: { rootPath: storageRoot },
    extraction: { enabled: true, ruleBased: true, llmBased: true },
    privacy: { enabled: true },
    hooks: { enabled: true },
  }));
  process.env.THEBIGBRAIN_CONFIG = configPath;
  process.env.THEBIGBRAIN_STORAGE_ROOT = storageRoot;
  process.env.THEBIGBRAIN_LLM_API_KEY = "fake-test-credential";
  for (const name of ["THEBIGBRAIN_EXTRACTION_ENABLED", "THEBIGBRAIN_PRIVACY_ENABLED", "THEBIGBRAIN_HOOKS_ENABLED"]) {
    delete process.env[name];
  }

  const { captureChatSession } = await import("../../src/hooks/capture.js");
  const { storage } = await import("../../src/storage/index.js");
  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const { detectProject } = await import("../../src/project-detection/index.js");

  const projectDir = join(root, "capture-project");
  mkdirSync(projectDir);
  const projectId = detectProject(projectDir).id;
  const sessionID = "ses_capture-1";
  const email = "chat-owner@example.test";
  let messages = [
    {
      type: "user",
      text: `We agreed to keep draft retention for 37 days. Owner: ${email}`,
      time: { created: 1000 },
    },
    {
      type: "assistant",
      content: [{ type: "text", text: "Understood. Draft retention is 37 days." }],
      time: { created: 2000, completed: 3000 },
    },
  ];

  let reply = {
    summary: `Configured retention. Owner ${email}`,
    decisions: [{
      title: "Draft retention",
      context: "",
      decision: "Keep drafts for 37 days",
      rationale: "Review window",
      alternatives: [],
      confidence: 1,
    }],
    gotchas: [],
    conventions: [],
    patterns: [],
  };
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = String(options?.body);
    assert.match(body, /37 days/);
    assert.match(body, /\[REDACTED_EMAIL\]/);
    assert.doesNotMatch(body, /chat-owner@example\.test/);
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(reply) }] } }],
    });
  });

  const ctx = {
    directory: projectDir,
    session: {
      context: async () => messages,
      get: async () => ({ id: sessionID }),
    },
  };

  assert.equal(await captureChatSession(ctx, sessionID), true);
  assert.equal(fetchMock.mock.callCount(), 1);

  const context = await storage.readProjectContext(projectId);
  assert.equal(context?.decisions[0]?.decision, "Keep drafts for 37 days");
  assert.equal(context?.sessionIndex[0]?.id, sessionID);
  assert.equal(context?.sessionIndex[0]?.summary, "Configured retention. Owner [REDACTED_EMAIL]");

  const log = storage.readSessionLog(projectId);
  assert.equal(log.match(new RegExp(`<!-- session:${sessionID} -->`, "g"))?.length, 1);
  assert.match(log, /Keep drafts for 37 days/);
  assert.doesNotMatch(log, /chat-owner@example\.test/);

  const recalled = await handleSessionStart(projectDir);
  assert.match(recalled.systemPromptAddition, /Keep drafts for 37 days/);
  assert.doesNotMatch(recalled.systemPromptAddition, /chat-owner@example\.test/);

  // Same transcript on another idle event must not re-run extraction.
  assert.equal(await captureChatSession(ctx, sessionID), false);
  assert.equal(fetchMock.mock.callCount(), 1);

  // A later turn updates project memory but keeps the earlier session log entry.
  messages = [
    ...messages,
    { type: "user", text: "Also use SQLite for local storage.", time: { created: 4000 } },
    {
      type: "assistant",
      content: [{ type: "text", text: "SQLite is now the storage choice." }],
      time: { created: 5000, completed: 6000 },
    },
  ];
  reply = {
    ...reply,
    decisions: [
      ...reply.decisions,
      {
        title: "Local storage",
        context: "",
        decision: "Use SQLite for local storage",
        rationale: "",
        alternatives: [],
        confidence: 1,
      },
    ],
  };
  assert.equal(await captureChatSession(ctx, sessionID), true);
  assert.equal(fetchMock.mock.callCount(), 2);
  const updated = await storage.readProjectContext(projectId);
  assert.deepEqual(updated?.decisions.map(decision => decision.title).sort(), ["Draft retention", "Local storage"]);
  assert.equal(storage.readSessionLog(projectId).match(new RegExp(`<!-- session:${sessionID} -->`, "g"))?.length, 1);

  // Child sessions and incomplete chats are skipped.
  const childCtx = { ...ctx, session: { ...ctx.session, get: async () => ({ id: "ses_child", parentID: sessionID }) } };
  assert.equal(await captureChatSession(childCtx, "ses_child"), false);
  const userOnlyCtx = {
    directory: projectDir,
    session: { context: async () => [{ type: "user", text: "No reply yet" }] },
  };
  assert.equal(await captureChatSession(userOnlyCtx, "ses_user_only"), false);
  assert.equal(fetchMock.mock.callCount(), 2);
});
