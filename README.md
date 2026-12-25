# TheBigBrain 🧠

Local Markdown memory for OpenCode V2. The plugin loads your saved preferences and project knowledge into new chats.

## Features

- **Persistent Memory**: Loads saved preferences, project context, and decisions across sessions
- **Project-Aware**: Automatically detects projects via git remote and isolates knowledge per project
- **Hook Integration**: Adds saved memory to model requests in normal OpenCode chat

## Architecture

```
~/.opencode-brain/
├── global/
│   └── taste.md              # Your global preferences (code style, tools, mental models)
├── projects/
│   └── {project-slug}/
│       ├── context.md        # Domain knowledge, decisions, and gotchas
│       ├── remembered.md     # Notes saved with /brain-remember
│       └── sessions.md       # Append-only session log
└── sessions/
    ├── {session-id}.json     # Raw session metadata
    └── {session-id}.extracted.json  # Extracted knowledge
```

## Installation

```bash
# Clone and install
git clone --branch master https://github.com/The1OnlyDhi/thebigbrain.git
cd thebigbrain
pnpm install
pnpm build

pnpm cli init
```

Add the absolute path to `dist/hooks` to the `plugins` array in your OpenCode
`opencode.json(c)`. Use the global config for all projects, or the project config
for a single workspace. Keep existing entries.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["C:/Users/you/Documents/thebigbrain/dist/hooks"]
}
```

To uninstall, remove that entry from the array. Your Markdown files stay in place.

## Configuration

Optional: Custom config at `~/.thebigbrain/config.json` or `.thebigbrain.json` in project root.

## Usage

### In OpenCode

Edit `global/taste.md` to add a preference, then start a new OpenCode chat and
ask about it. The plugin also reads the current project's `context.md` when
present. When a chat finishes a reply, TheBigBrain captures the redacted
transcript, appends one entry to the project's `sessions.md`, and updates
`context.md` with any extracted user facts, preferences, decisions, gotchas,
conventions, and patterns. The next chat for that project recalls them
automatically.

To save a note directly from chat, run `/brain-remember Release codename: Orbit 732`
in a project. In a fresh chat for the same project, ask for the release codename
without using tools. Notes live in `projects/<project-slug>/remembered.md` under
the memory directory.

### Manual commands

```bash
# Check health
pnpm cli doctor

# Show project context
pnpm cli show my-project

# View global taste
pnpm cli taste

# Detect current project
pnpm cli detect

# Show config
pnpm cli config
```

## Privacy

Built-in redaction patterns for:
- API keys (OpenAI, Anthropic, Google, AWS, generic)
- Passwords and connection strings
- Private keys (SSH, PGP)
- Bearer tokens

Add custom patterns in config.

## Extractor

### Rule-Based (always runs)
- Detects test conventions, config patterns, git commit style
- Identifies package manager, test runner
- Finds recurring command/error patterns
- Tracks tool usage frequency
- Captures explicit user facts and preferences (for example favorite film or tools)

### LLM-Based (requires API key)
- Extracts user facts and preferences stated in chat
- Extracts architectural decisions with rationale
- Identifies gotchas and tribal knowledge
- Discovers coding conventions
- Generates narrative summaries

## Development

```bash
# Install deps
pnpm install

# Build
pnpm build

# Run tests
pnpm test

# Lint
pnpm lint

# Format
pnpm format

# Dev mode (watch)
pnpm dev
```

## Project Structure

```
src/
├── cli/              # CLI commands
├── config/           # Configuration loading & validation
├── extractor/        # Rule-based & LLM extraction
├── hooks/            # SessionStart/SessionEnd hooks
├── privacy/          # Redaction engine
├── project-detection/# Git remote/folder detection
├── storage/          # Markdown/JSON storage
└── types.ts          # TypeScript types
```

## License

MIT
