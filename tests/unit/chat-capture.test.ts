import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import { buildChatSessionMeta, formatTranscript } from "../../src/hooks/capture.js";

describe("chat capture formatting", () => {
  it("keeps only user and assistant text in the transcript", () => {
    const messages = [
      { type: "user", text: "  Keep drafts for 37 days.  ", time: { created: 1000 } },
      {
        type: "assistant",
        content: [
          { type: "reasoning", text: "private reasoning" },
          { type: "tool", text: "tool output" },
          { type: "text", text: "Noted." },
          { type: "text", text: "Drafts are kept for 37 days." },
        ],
        time: { created: 2000, completed: 4000 },
      },
      { type: "idle", time: { created: 5000 } },
      { type: "user", text: "   " },
    ];

    const transcript = formatTranscript(messages);
    assert.equal(
      transcript,
      "User: Keep drafts for 37 days.\n\nAssistant: Noted.\nDrafts are kept for 37 days."
    );
    assert.doesNotMatch(transcript, /private reasoning|tool output/);
  });

  it("builds session metadata from message timestamps", () => {
    const meta = buildChatSessionMeta("ses_abc-123", "capture-project", [
      { type: "user", text: "Hi", time: { created: 1000 } },
      { type: "assistant", content: [{ type: "text", text: "Hello" }], time: { created: 2000, completed: 4500 } },
    ]);

    assert.equal(meta.id, "ses_abc-123");
    assert.equal(meta.projectSlug, "capture-project");
    assert.equal(meta.startedAt, new Date(1000).toISOString());
    assert.equal(meta.endedAt, new Date(4500).toISOString());
    assert.equal(meta.durationMs, 3500);
    assert.equal(meta.workingDirectory, ".");
    assert.deepEqual(meta.commands, []);
  });

  it("falls back to the current time when messages have no timestamps", () => {
    const before = Date.now();
    const meta = buildChatSessionMeta("ses_now", "capture-project", []);
    const after = Date.now();

    assert.equal(meta.durationMs, 0);
    const started = Date.parse(meta.startedAt);
    assert.ok(started >= before && started <= after);
  });
});
