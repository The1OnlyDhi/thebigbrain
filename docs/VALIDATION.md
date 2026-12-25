# Phase 6: Cross-session memory validation

Run `pnpm build`, then `node scripts/validate-memory.mjs`. The script uses
temporary storage and independent OpenCode CLI runs. Set `BRAIN_OPENCODE_CLI`
if `opencode` is not on `PATH`, and `BRAIN_OPENCODE_MODEL` to override the
chat model.

Verified on Windows, Node.js 24, and OpenCode CLI 2.6.7:

| Scenario | Observed result |
| --- | --- |
| Project A chooses Zod | The explicit choice was stored in `context.md` using the local rule extractor. |
| New chat in project A | Answered `Zod` without a hint. |
| New chat in project B | Answered `UNKNOWN`. |
| Synthetic Gemini-style API key in the first chat | Storage held `[REDACTED_API_KEY]`; the fixture key was absent from all BigBrain files. |
| 50 captured sessions across 10 projects | 55,850 bytes, below 50 MB. |
| 50 local context injections | Slowest was 107.9 ms, below 500 ms. |

The chat check uses a real OpenCode model but deliberately disables Gemini
extraction to validate the rule-based fallback. The load check uses synthetic
transcripts through the real capture and injection code; its timings exclude
OpenCode startup and provider round trips.
