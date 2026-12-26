import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

it("isolates colliding legacy slugs across recall, capture, /brain-remember, and session moves", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-isolation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, "config.json");
  const storageRoot = join(root, "memory");
  writeFileSync(configPath, JSON.stringify({
    storage: { rootPath: storageRoot },
    extraction: { enabled: true, ruleBased: true, llmBased: false },
    privacy: { enabled: true },
    hooks: { enabled: true },
  }));
  process.env.THEBIGBRAIN_CONFIG = configPath;
  process.env.THEBIGBRAIN_STORAGE_ROOT = storageRoot;
  for (const name of [
    "THEBIGBRAIN_EXTRACTION_ENABLED",
    "THEBIGBRAIN_LLM_ENABLED",
    "THEBIGBRAIN_PRIVACY_ENABLED",
    "THEBIGBRAIN_HOOKS_ENABLED",
  ]) {
    delete process.env[name];
  }

  const { captureChatSession } = await import("../../src/hooks/capture.js");
  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const { detectProject } = await import("../../src/project-detection/index.js");
  const { storage } = await import("../../src/storage/index.js");
  const { default: plugin } = await import("../../src/hooks/server.js");

  const repoA = join(root, "clone-a");
  const repoB = join(root, "clone-b");
  mkdirSync(repoA, { recursive: true });
  mkdirSync(repoB, { recursive: true });
  createGitRepo(repoA, "https://github.com/acme-tools/app.git");
  createGitRepo(repoB, "https://github.com/acme/tools-app.git");
  const projectA = detectProject(repoA);
  const projectB = detectProject(repoB);
  assert.equal(projectA.slug, "acme-tools-app");
  assert.equal(projectB.slug, "acme-tools-app");
  assert.equal(projectA.identity, "git:github.com/acme-tools/app");
  assert.equal(projectB.identity, "git:github.com/acme/tools-app");
  assert.notEqual(projectA.id, projectB.id);

  const capture = async (repo: string, sessionID: string, fact: string) => {
    const messages = [
      { type: "user", text: `Remember database: ${fact}`, time: { created: 1000 } },
      {
        type: "assistant",
        content: [{ type: "text", text: `Noted ${fact}.` }],
        time: { created: 2000, completed: 3000 },
      },
    ];
    const ctx = {
      directory: repo,
      session: {
        context: async () => messages,
        get: async () => ({ id: sessionID, location: { directory: repo } }),
      },
    };
    assert.equal(await captureChatSession(ctx, sessionID), true);
  };

  await capture(repoA, "ses_iso_a", "postgres-alpha");
  await capture(repoB, "ses_iso_b", "postgres-beta");

  assert.match((await storage.readProjectContext(projectA.id))?.facts?.[0]?.value ?? "", /postgres-alpha/);
  assert.match((await storage.readProjectContext(projectB.id))?.facts?.[0]?.value ?? "", /postgres-beta/);
  assert.doesNotMatch(storage.readSessionLog(projectA.id), /postgres-beta/);
  assert.doesNotMatch(storage.readSessionLog(projectB.id), /postgres-alpha/);

  const recalledA = (await handleSessionStart(repoA)).systemPromptAddition;
  const recalledB = (await handleSessionStart(repoB)).systemPromptAddition;
  assert.match(recalledA, /Database: postgres-alpha/);
  assert.doesNotMatch(recalledA, /postgres-beta/);
  assert.match(recalledB, /Database: postgres-beta/);
  assert.doesNotMatch(recalledB, /postgres-alpha/);

  const commands = new Map<string, { execute(input: { sessionID: string; prompt: { text: string } }): Promise<void> }>();
  const sessions = new Map<string, { location: { directory: string }; time: { archived: boolean } }>();
  const fakeCtx = {
    command: {
      transform: async (callback: (editor: { add(definition: { name: string; execute: (input: { sessionID: string; prompt: { text: string } }) => Promise<void> }): void }) => void) => {
        callback({ add: definition => { commands.set(definition.name, definition); } });
      },
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => {
        const session = sessions.get(sessionID);
        if (!session) throw new Error("Missing fake session");
        return session;
      },
      synthetic: async () => undefined,
      hook: async () => undefined,
    },
    event: {
      subscribe: () => ({
        [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
      }),
    },
  };
  const cleanup = await plugin.setup(fakeCtx as unknown as Parameters<typeof plugin.setup>[0]);
  t.after(() => cleanup?.());
  const remember = commands.get("brain-remember");
  assert.ok(remember, "brain-remember command must be registered");

  sessions.set("ses_remember", { location: { directory: repoA }, time: { archived: false } });
  await remember.execute({ sessionID: "ses_remember", prompt: { text: "Alpha launch code: ORBIT-A" } });
  sessions.set("ses_remember", { location: { directory: repoB }, time: { archived: false } });
  await remember.execute({ sessionID: "ses_remember", prompt: { text: "Beta launch code: ORBIT-B" } });

  assert.equal(existsSync(join(storageRoot, "projects", projectA.slug)), false);
  assert.equal(existsSync(join(storageRoot, "projects", projectB.slug)), false);
  assert.match(storage.readProjectNotes(projectA.id), /ORBIT-A/);
  assert.doesNotMatch(storage.readProjectNotes(projectA.id), /ORBIT-B/);
  assert.match(storage.readProjectNotes(projectB.id), /ORBIT-B/);
  assert.doesNotMatch(storage.readProjectNotes(projectB.id), /ORBIT-A/);

  const afterRememberA = (await handleSessionStart(repoA)).systemPromptAddition;
  const afterRememberB = (await handleSessionStart(repoB)).systemPromptAddition;
  assert.match(afterRememberA, /ORBIT-A/);
  assert.doesNotMatch(afterRememberA, /ORBIT-B/);
  assert.match(afterRememberB, /ORBIT-B/);
  assert.doesNotMatch(afterRememberB, /ORBIT-A/);

  const switchMessages = [
    { type: "user", text: "Remember cache: alpha-cache", time: { created: 1000 } },
    { type: "assistant", content: [{ type: "text", text: "Noted." }], time: { created: 2000, completed: 3000 } },
  ];
  let activeDirectory = repoA;
  const switchCtx = {
    directory: repoA,
    session: {
      context: async () => switchMessages,
      get: async () => ({ id: "ses_switch", location: { directory: activeDirectory } }),
    },
  };
  assert.equal(await captureChatSession(switchCtx, "ses_switch"), true);

  activeDirectory = repoB;
  switchMessages.push({ type: "location-switched", location: { directory: repoB }, time: { created: 4000 } });
  switchCtx.directory = repoB;
  switchMessages.push(
    { type: "user", text: "Remember cache: beta-cache", time: { created: 5000 } },
    { type: "assistant", content: [{ type: "text", text: "Noted." }], time: { created: 6000, completed: 7000 } },
  );
  assert.equal(await captureChatSession(switchCtx, "ses_switch"), true);
  assert.equal(await captureChatSession(switchCtx, "ses_switch"), false);

  const factsA = (await storage.readProjectContext(projectA.id))?.facts ?? [];
  const factsB = (await storage.readProjectContext(projectB.id))?.facts ?? [];
  assert.deepEqual(factsA.find(fact => fact.topic.toLowerCase() === "cache"), { topic: "Cache", value: "alpha-cache" });
  assert.deepEqual(factsB.find(fact => fact.topic.toLowerCase() === "cache"), { topic: "Cache", value: "beta-cache" });
  assert.doesNotMatch(storage.readSessionLog(projectB.id), /alpha-cache/);
  assert.doesNotMatch(storage.readSessionLog(projectA.id), /beta-cache/);

  const localA = join(root, "one", "shared-app");
  const localB = join(root, "two", "shared-app");
  mkdirSync(localA, { recursive: true });
  mkdirSync(localB, { recursive: true });
  assert.equal(detectProject(localA).slug, "shared-app");
  assert.equal(detectProject(localB).slug, "shared-app");
  assert.notEqual(detectProject(localA).id, detectProject(localB).id);
  sessions.set("ses_local", { location: { directory: localA }, time: { archived: false } });
  await remember.execute({ sessionID: "ses_local", prompt: { text: "Local code: ONLY-ONE" } });
  sessions.set("ses_local", { location: { directory: localB }, time: { archived: false } });
  await remember.execute({ sessionID: "ses_local", prompt: { text: "Local code: ONLY-TWO" } });
  assert.match((await handleSessionStart(localA)).systemPromptAddition, /ONLY-ONE/);
  assert.doesNotMatch((await handleSessionStart(localA)).systemPromptAddition, /ONLY-TWO/);
  assert.match((await handleSessionStart(localB)).systemPromptAddition, /ONLY-TWO/);
  assert.doesNotMatch((await handleSessionStart(localB)).systemPromptAddition, /ONLY-ONE/);
});
