# Privacy

TheBigBrain stores memory on disk in readable Markdown and JSON. It does not
encrypt those files or automatically sync them. Use filesystem permissions
appropriate for the machine and treat backups as copies of the same data.

By default, regex redaction covers recognized keys, passwords, connection
strings, tokens, private keys and email addresses. Redaction applies at
memory write and recall boundaries and before optional Gemini extraction.
It does not guarantee detection of every secret format; `privacy.customPatterns`
can supplement the built-in patterns.

Recall sends selected saved context to the model handling the OpenCode chat.
Optional Gemini extraction separately sends redacted session evidence to
Google. To keep BigBrain extraction local, set `extraction.llmBased` to `false`.
OpenCode still controls where its own chat requests and transcripts go.

Project isolation scopes BigBrain injection and capture. Moving an existing
OpenCode session preserves its conversation history in OpenCode. Archiving
or deleting a session clears its temporary task context from BigBrain; it
does not remove durable project notes or historical extraction records.

`brain sync --dry-run` lists durable Markdown paths and change types. It
does not display contents, transfer files, or include temporary task context.
