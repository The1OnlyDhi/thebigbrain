#!/bin/bash
# Install TheBigBrain hooks into OpenCode

set -e

HOOKS_DIR="$HOME/.Codex/hooks"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

echo "🔧 Installing TheBigBrain hooks..."

# Create hooks directory
mkdir -p "$HOOKS_DIR"

# SessionStart hook
cat > "$HOOKS_DIR/session-start.sh" << 'EOF'
#!/bin/bash
# TheBigBrain SessionStart hook
# This runs when an OpenCode session starts

THEBIGBRAIN_CLI="$HOME/.local/bin/brain"
if [ ! -f "$THEBIGBRAIN_CLI" ]; then
  # Try to find brain in PATH
  THEBIGBRAIN_CLI=$(which brain 2>/dev/null || echo "")
fi

if [ -n "$THEBIGBRAIN_CLI" ]; then
  # Capture the context injection output
  CONTEXT_OUTPUT=$("$THEBIGBRAIN_CLI" session-start --cwd "$PWD" 2>/dev/null)
  if [ -n "$CONTEXT_OUTPUT" ]; then
    # Write to a temp file that the agent can read
    echo "$CONTEXT_OUTPUT" > "/tmp/thebigbrain-context-$$.txt"
    export THEBIGBRAIN_CONTEXT_FILE="/tmp/thebigbrain-context-$$.txt"
  fi
fi
EOF

chmod +x "$HOOKS_DIR/session-start.sh"

# SessionEnd hook
cat > "$HOOKS_DIR/session-end.sh" << 'EOF'
#!/bin/bash
# TheBigBrain SessionEnd hook
# This runs when an OpenCode session ends

THEBIGBRAIN_CLI="$HOME/.local/bin/brain"
if [ ! -f "$THEBIGBRAIN_CLI" ]; then
  THEBIGBRAIN_CLI=$(which brain 2>/dev/null || echo "")
fi

if [ -n "$THEBIGBRAIN_CLI" ]; then
  # Session data would be passed via environment variables by OpenCode
  # For now, we just trigger a save
  SESSION_ID="${OPENCODE_SESSION_ID:-$(date +%s)}"
  PROJECT_SLUG=$(basename "$PWD")
  
  # Create minimal session data
  cat > "/tmp/thebigbrain-session-$SESSION_ID.json" << EOD
{
  "id": "$SESSION_ID",
  "projectSlug": "$PROJECT_SLUG",
  "startedAt": "${OPENCODE_SESSION_STARTED_AT:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}",
  "commands": [],
  "filesEdited": [],
  "errors": [],
  "workingDirectory": "$PWD"
}
EOD

  # Note: Full session capture requires OpenCode integration
  # This is a placeholder for the hook structure
  echo "[TheBigBrain] Session $SESSION_ID ended" >&2
fi

# Cleanup context file
if [ -n "$THEBIGBRAIN_CONTEXT_FILE" ] && [ -f "$THEBIGBRAIN_CONTEXT_FILE" ]; then
  rm -f "$THEBIGBRAIN_CONTEXT_FILE"
fi
EOF

chmod +x "$HOOKS_DIR/session-end.sh"

echo "✅ Hooks installed to $HOOKS_DIR"
echo ""
echo "Hooks installed:"
echo "  - $HOOKS_DIR/session-start.sh"
echo "  - $HOOKS_DIR/session-end.sh"
echo ""
echo "Note: These hooks require the 'brain' CLI to be in PATH."
echo "Run 'pnpm build && pnpm link --global' to install the CLI globally."