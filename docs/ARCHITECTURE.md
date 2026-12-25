# Architecture

1. OpenCode loads `dist/hooks/server.js` as a V2 plugin. Before a primary
   model request, the `context` hook reads the session's current location,
   resolves its project slug, and builds a bounded system memory block.
2. On idle, the capture hook reads the available user/assistant transcript,
   skips child sessions and duplicate captures, and passes eligible evidence
   to the extractors. Local rules operate even when Gemini is unavailable.
3. The extractor merges knowledge into the project's `context.md`, records
   derived session JSON, and appends to the per-project `sessions.md`.
4. Session archive and delete events remove temporary `SESSION_CONTEXT.md`.
   Persistent notes and facts live independently of the OpenCode session.

Storage defaults to `~/.opencode-brain/`:

| Path | Contents |
| --- | --- |
| `global/taste.md` | Cross-project preferences |
| `projects/<slug>/context.md` | Project Markdown and extracted knowledge |
| `projects/<slug>/remembered.md` | Explicit project notes |
| `projects/<slug>/sessions.md` | Append-only project history |
| `sessions/<id>.json`, `sessions/<id>.extracted.json` | Session metadata and extraction records |
| `sessions/<id>/SESSION_CONTEXT.md` | Temporary task context |

User configuration and environment overrides are merged with
`config/default-config.json`. Phase-specific implementation details and limits
are covered in [the specification](SPEC.md) and [privacy notes](PRIVACY.md).
