import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("redacts session files, Gemini payloads and replies, and recalled Markdown", async t => {
  const root = mkdtempSync(join(tmpdir(), "thebigbrain-privacy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, "config.json");
  writeFileSync(configPath, JSON.stringify({
    storage: { rootPath: root },
    extraction: { enabled: true, ruleBased: true, llmBased: true },
    privacy: { enabled: true },
    hooks: { enabled: true },
  }));
  process.env.THEBIGBRAIN_CONFIG = configPath;
  process.env.THEBIGBRAIN_STORAGE_ROOT = root;
  process.env.THEBIGBRAIN_LLM_API_KEY = "fake-test-credential";
  for (const name of ["THEBIGBRAIN_EXTRACTION_ENABLED", "THEBIGBRAIN_PRIVACY_ENABLED", "THEBIGBRAIN_HOOKS_ENABLED"]) {
    delete process.env[name];
  }

  const { handleSessionEnd } = await import("../../src/hooks/session-end.js");
  const { handleSessionStart } = await import("../../src/hooks/session-start.js");
  const { runExtraction } = await import("../../src/extractor/index.js");
  const { extractLLM } = await import("../../src/extractor/llm-based.js");
  const { detectProject } = await import("../../src/project-detection/index.js");
  const { storage } = await import("../../src/storage/index.js");
  const apiKey = `AIza${"x".repeat(35)}`;
  const pemBody = "FAKE-PRIVATE-KEY-BODY";
  const email = "example@thebigbrain.test";
  const timestamp = new Date().toISOString();
  const meta = {
    id: "privacy-test",
    projectSlug: detectProject(root).slug,
    startedAt: timestamp,
    commands: [{ command: `echo ${apiKey}`, timestamp }],
    filesEdited: [{ path: join(root, `notes-${email}.md`), operation: "edit" as const, timestamp }],
    errors: [{
      message: `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`,
      timestamp,
    }],
    workingDirectory: root,
  };

  await handleSessionEnd(meta);
  const session = readFileSync(join(root, "sessions", `${meta.id}.json`), "utf8");
  assert.doesNotMatch(session, /AIza|FAKE-PRIVATE-KEY-BODY|example@/);
  assert.match(session, /REDACTED_API_KEY/);
  assert.match(session, /REDACTED_PRIVATE_KEY/);
  assert.match(session, /REDACTED_EMAIL/);
  assert.equal(JSON.parse(session).workingDirectory, ".");

  const sessionLog = storage.readSessionLog(meta.projectSlug);
  assert.match(sessionLog, /<!-- session:privacy-test -->/);
  assert.match(sessionLog, /\[REDACTED_EMAIL\]/);
  assert.doesNotMatch(sessionLog, /AIza|FAKE-PRIVATE-KEY-BODY|example@/);

  storage.appendProjectNote(meta.projectSlug, `Maintainer: ${email}`);
  const notesOnly = await handleSessionStart(root);
  assert.equal(notesOnly.projectContext, null);
  assert.match(notesOnly.systemPromptAddition, /Maintainer: \[REDACTED_EMAIL\]/);
  assert.ok(!notesOnly.systemPromptAddition.includes(email));

  await storage.updateProjectContext(meta.projectSlug, { context: `Release codename: ORBIT. Contact: ${email}` });
  const { systemPromptAddition } = await handleSessionStart(root);
  assert.match(systemPromptAddition, /Release codename: ORBIT/);
  assert.match(systemPromptAddition, /REDACTED_EMAIL/);
  assert.ok(!systemPromptAddition.includes(email));

  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    assert.equal(request.generationConfig.responseMimeType, "application/json");
    assert.ok(request.generationConfig.responseSchema.required.includes("decisions"));
    assert.doesNotMatch(String(options?.body), /AIza|FAKE-PRIVATE-KEY-BODY|example@/);
    assert.match(String(options?.body), /REDACTED_PRIVATE_KEY/);
    assert.match(String(options?.body), /Keep drafts for seven days/);
    assert.doesNotMatch(String(options?.body), /transcript@example\.test/);
    assert.match(String(options?.body), /Owner: \[REDACTED_EMAIL\]/);
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify({
        summary: `Contact ${email}`,
        patterns: [{
          name: "draft-retention",
          description: "Drafts are kept for seven days.",
          occurrences: 1,
          files: [],
          confidence: 0.9,
        }],
      }) }] } }],
    });
  });
  const labeledSecret = "synthetic-labeled-fixture";
  await runExtraction(meta, [
    "User: Keep drafts for seven days. Owner: transcript@example.test",
    `Remember password: ${labeledSecret}`,
    "Remember validation library: Zod",
  ].join("\n"));
  assert.equal(fetchMock.mock.callCount(), 1);
  const payload = String(fetchMock.mock.calls[0]?.arguments[1]?.body);
  assert.ok(!payload.includes(labeledSecret), "Gemini evidence must redact the labeled value");
  assert.match(payload, /\[REDACTED_PASSWORD\]/);
  const extracted = await storage.readExtractedKnowledge(meta.id);
  assert.equal(extracted?.summary, "Contact [REDACTED_EMAIL]");
  assert.equal(extracted?.patterns[0]?.name, "draft-retention");
  assert.equal((await storage.readProjectContext(meta.projectSlug))?.sessionIndex[0]?.summary, "Contact [REDACTED_EMAIL]");
  assert.equal(storage.readSessionLog(meta.projectSlug).match(/<!-- session:privacy-test -->/g)?.length, 1);
  const savedExtraction = readFileSync(join(root, "sessions", `${meta.id}.extracted.json`), "utf8");
  const savedContext = readFileSync(join(root, "projects", meta.projectSlug, "context.md"), "utf8");
  const recalled = (await handleSessionStart(root)).systemPromptAddition;
  for (const [surface, text] of Object.entries({
    "session metadata": session,
    "extracted JSON": savedExtraction,
    "project Markdown": savedContext,
    "session log": storage.readSessionLog(meta.projectSlug),
    recall: recalled,
  })) {
    assert.ok(!text.includes(labeledSecret), `${surface} must not contain the labeled value`);
  }
  assert.match(recalled, /Validation library: Zod/);

  const fresh = { ...meta, id: "fresh-session", projectSlug: "fresh-project", durationMs: 12345 };
  await storage.writeSession(fresh);
  fetchMock.mock.mockImplementation(async () => Response.json({
    candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify({
      summary: "Configured draft retention.",
      decisions: [{
        title: "Draft retention", context: "", decision: "Keep drafts for seven days",
        rationale: "", alternatives: [], confidence: 1,
      }],
    }) }] } }],
  }));
  await Promise.all([runExtraction(fresh.id), runExtraction(fresh.id)]);
  const freshContext = await storage.readProjectContext(fresh.projectSlug);
  assert.equal(freshContext?.decisions.length, 1);
  assert.equal(freshContext?.decisions[0]?.decision, "Keep drafts for seven days");
  assert.deepEqual(freshContext?.sessionIndex.map(({ id, durationMs }) => ({ id, durationMs })), [
    { id: fresh.id, durationMs: 12345 },
  ]);
  const freshLog = storage.readSessionLog(fresh.projectSlug);
  assert.equal(freshLog.match(/<!-- session:fresh-session -->/g)?.length, 1);
  assert.match(freshLog, /Configured draft retention\./);
  assert.match(freshLog, /Keep drafts for seven days/);

  fetchMock.mock.mockImplementation(async () => Response.json({
    candidates: [{ content: { role: "model", parts: [{ text: '{"summary":"Okay","decisions":[{"title":"Incomplete"}]}' }] } }],
  }));
  assert.deepEqual(await extractLLM(meta), {});
});
