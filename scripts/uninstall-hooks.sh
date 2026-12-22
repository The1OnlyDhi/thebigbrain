#!/bin/bash
# Uninstall TheBigBrain hooks from OpenCode

set -e

HOOKS_DIR="$HOME/.Codex/hooks"

echo "🗑️  Uninstalling TheBigBrain hooks..."

if [ -f "$HOOKS_DIR/session-start.sh" ]; then
  rm "$HOOKS_DIR/session-start.sh"
  echo "✓ Removed session-start.sh"
fi

if [ -f "$HOOKS_DIR/session-end.sh" ]; then
  rm "$HOOKS_DIR/session-end.sh"
  echo "✓ Removed session-end.sh"
fi

# Clean up any temp files
rm -f /tmp/thebigbrain-context-*.txt
rm -f /tmp/thebigbrain-session-*.json

echo "✅ TheBigBrain hooks uninstalled"