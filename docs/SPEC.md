# TheBigBrain specification

TheBigBrain adds local, cross-session memory to OpenCode V2. A new chat
receives global preferences and the active project's saved knowledge. Git
remote slugs identify projects; projects without a remote use the folder name.

- Save a durable project note with `/brain-remember <one line>`.
- Set temporary task context with `/brain-context <one line>`. It applies to
  the current chat, persists between replies, and clears on archive or delete.
- Completed chats can contribute explicit facts through local rules and
  decisions, conventions, patterns, and gotchas through optional Gemini
  extraction. A missing or rejected credential leaves local rules available.
- A moved session reads its new project's memory. Capture after a move uses
  the new segment rather than copying earlier project discussion.
- The entire added memory block is capped at 3,999 UTF-8 bytes, or the lower
  configured budget. The cap is a conservative approximation for token use.
- `brain doctor` checks configuration, writable local storage, and the local
  OpenCode plugin registration. `brain show` displays saved memory.
  `brain sync --dry-run` optionally compares durable Markdown with a local
  snapshot. Remote sync is outside v0.1.0.

See [validation](VALIDATION.md) for tested isolation, redaction, and load limits.
