import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { previewSync } from "../../src/cli/sync-preview.js";

it("previews durable Markdown changes without returning file contents or temporary session files", async t => {
  const root = mkdtempSync(join(tmpdir(), "brain-sync-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const local = join(root, "local");
  const baseline = join(root, "baseline");
  function write(directory: string, path: string, text: string) {
    const file = join(directory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  write(local, "global/taste.md", "new");
  write(baseline, "global/taste.md", "old");
  write(local, "projects/demo/context.md", "added");
  write(baseline, "projects/demo/remembered.md", "removed");
  write(local, "sessions/ses_test/SESSION_CONTEXT.md", "temporary");
  assert.deepEqual(await previewSync(local, baseline), [
    'M "global/taste.md"',
    'A "projects/demo/context.md"',
    'D "projects/demo/remembered.md"',
  ]);
});
