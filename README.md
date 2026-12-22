# TheBigBrain 🧠

Cross-session memory brain for OpenCode — learns your taste, domain knowledge, and workflow vibes across sessions.

## Features

- **Persistent Memory**: Remembers your coding preferences, project context, and decisions across sessions
- **Project-Aware**: Automatically detects projects via git remote and isolates knowledge per project
- **Privacy-First**: Redacts secrets, API keys, passwords, and PII before storage
- **AI-Powered Extraction**: Uses Google Gemini to extract decisions, patterns, and gotchas from sessions
- **Rule-Based Fallback**: Works without API keys for basic convention detection
- **Hook Integration**: Auto-loads context on session start, captures on session end

## Architecture

```
~/.opencode-brain/
├── global/
│   └── taste.md              # Your global preferences (code style, tools, mental models)
├── projects/
│   └── {project-slug}/
│       ├── context.md        # Domain knowledge narrative
│       ├── decisions.md      # Architectural decisions (ADR-style)
│       └── gotchas.md        # Tribal knowledge, traps, workarounds
└── sessions/
    ├── {session-id}.json     # Raw session metadata
    └── {session-id}.extracted.json  # Extracted knowledge
```

## Installation

```bash
# Clone and install
git clone https://github.com/The1OnlyDhi/thebigbrain
cd thebigbrain
pnpm install
pnpm build

# Install CLI globally
pnpm link --global

# Initialize brain storage
brain init

# Install OpenCode hooks
./scripts/install-hooks.sh
```

## Configuration

Set your Google Gemini API key for AI-powered extraction:

```bash
export GOOGLE_GENERATIVE_AI_API_KEY=your_api_key
```

Optional: Custom config at `~/.thebigbrain/config.json` or `.thebigbrain.json` in project root.

## Usage

### Automatic (via hooks)
Once hooks are installed, TheBigBrain automatically:
- Injects relevant context when you start a session
- Captures session metadata when you end a session
- Extracts knowledge and updates project context

### Manual commands

```bash
# Check health
brain doctor

# Show project context
brain show my-project

# View global taste
brain taste

# Detect current project
brain detect

# Validate config
brain config
```

## Privacy

Built-in redaction patterns for:
- API keys (OpenAI, Anthropic, Google, AWS, generic)
- Passwords and connection strings
- Private keys (SSH, PGP)
- Bearer tokens

Add custom patterns in config.

## How It Works

1. **SessionStart**: Detects project → loads global taste + project context → injects into system prompt
2. **During Session**: OpenCode tracks commands, file edits, errors (via session collector)
3. **SessionEnd**: Saves session log → runs extractor (rules + LLM) → updates project context
4. **Next Session**: Context automatically available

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