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
│       └── context.md        # Domain knowledge, decisions, and gotchas
└── sessions/
    ├── {session-id}.json     # Raw session metadata
    └── {session-id}.extracted.json  # Extracted knowledge
```

## Installation

```bash
# Clone and install
git clone --branch main https://github.com/The1OnlyDhi/thebigbrain.git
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

To uninstall, run `pnpm cli uninstall-hooks <path-to-opencode.jsonc>` from the
plugin checkout (or `sh scripts/uninstall-hooks.sh <absolute-config-path>`).
Use `--plugin <directory>` if the registered build lives in another checkout.
The command removes matching entries; your Markdown files stay in place.

## Configuration

Optional: Custom config at `~/.thebigbrain/config.json` or `.thebigbrain.json` in project root.

## Usage

### In OpenCode

Edit `global/taste.md` to add a preference, then start a new OpenCode chat and
ask about it. The plugin also reads the current project's `context.md` when
present. Completed conversations can contribute to project memory. Use
`/brain-remember <note>` for a durable note or `/brain-context <note>` for
temporary context in the current chat.

See [specification](docs/SPEC.md), [architecture](docs/ARCHITECTURE.md),
[privacy](docs/PRIVACY.md), and [validation](docs/VALIDATION.md).

### Manual commands

```bash
# Check health
pnpm cli doctor

# Show project context
pnpm cli show my-project

# Preview A/M/D changes against a local snapshot (omit --against for an empty baseline)
pnpm cli sync --dry-run --against /path/to/snapshot

# View global taste
pnpm cli taste

# Detect current project
pnpm cli detect

# Show config
pnpm cli config
```

The sync preview lists paths for built-in durable Markdown memory only. It
doesn't show file contents, include session JSON or temporary session context,
write to either directory, or connect to a remote.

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

### LLM-Based (requires API key)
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

# Preview the changelog from Conventional Commits; pass a Git range for later releases
pnpm changelog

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
