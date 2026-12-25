import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("captures user facts when LLM extraction fails and recalls them in the next chat", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-fact-capture-"));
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
  process.env.THEBIGBRAIN_LLM_API_KEY = "expired-test-credential";
  for (const name of ["THEBIGBRAIN_EXTRACTION_ENABLED", "THEBIGBRAIN_PRIVACY_ENABLED", "THEBIGBRAIN_HOOKS_ENABLED"]) {
    delete process.env[name];
  }

  const { captureChatSession } = await import("../../src/hooks/capture.js");
  const { storage } = await import("../../src/storage/index.js");
  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const { detectProject } = await import("../../src/project-detection/index.js");

  const projectDir = join(root, "swift-3");
  mkdirSync(projectDir);
  const projectId = detectProject(projectDir).id;
  let activeDirectory = projectDir;
  const sessionID = "ses_fact_capture";
  const messages = [
    {
      type: "user",
      text: "film favorit gua : indiana jones and the temple of doom",
      time: { created: 1000 },
    },
    {
      type: "assistant",
      content: [{ type: "text", text: "Sip, selera lu bagus!" }],
      time: { created: 2000, completed: 3000 },
    },
  ];

  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { code: 401, message: "API key not valid", status: "UNAUTHENTICATED" },
  }, { status: 401 }));

  const ctx = {
    directory: projectDir,
    session: {
      context: async () => messages,
      get: async () => ({ id: sessionID, location: { directory: activeDirectory } }),
    },
  };

  assert.equal(await captureChatSession(ctx, sessionID), true);
  assert.equal(fetchMock.mock.callCount(), 1);

  const context = await storage.readProjectContext(projectId);
  assert.deepEqual(context?.facts, [
    { topic: "Film favorit", value: "indiana jones and the temple of doom" },
  ]);
  assert.equal(context?.sessionIndex[0]?.id, sessionID);

  const log = storage.readSessionLog(projectId);
  assert.match(log, /Facts & preferences:\n {2}- \*\*Film favorit\*\*: indiana jones and the temple of doom/);

  const recalled = await handleSessionStart(projectDir);
  assert.match(recalled.systemPromptAddition, /## USER FACTS & PREFERENCES\n- Film favorit: indiana jones and the temple of doom/);

  // Replaying the same transcript must not call the LLM again or duplicate the fact.
  assert.equal(await captureChatSession(ctx, sessionID), false);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal((await storage.readProjectContext(projectId))?.facts?.length, 1);

  activeDirectory = join(root, "project-b");
  mkdirSync(activeDirectory);
  const movedProjectId = detectProject(activeDirectory).id;
  messages.push({ type: "location-switched", time: { created: 4000 } });
  assert.equal(await captureChatSession(ctx, sessionID), false);
  messages.push(
    { type: "user", text: "my favorite film is Back to the Future", time: { created: 5000 } },
    { type: "assistant", content: [{ type: "text", text: "That replaces Indiana Jones." }], time: { created: 6000, completed: 7000 } },
  );
  assert.equal(await captureChatSession(ctx, sessionID), true);
  const movedRequest = String(fetchMock.mock.calls[1]?.arguments[1]?.body);
  assert.match(movedRequest, /Back to the Future/);
  assert.doesNotMatch(movedRequest, /indiana jones/i);
  const moved = await handleSessionStart(activeDirectory);
  assert.match(moved.systemPromptAddition, /Back to the Future/);
  assert.doesNotMatch(moved.systemPromptAddition, /indiana jones/i);
  assert.doesNotMatch(storage.readSessionLog(movedProjectId), /indiana jones/i);
  assert.doesNotMatch(storage.readSessionLog(projectId), /Back to the Future/);
});
