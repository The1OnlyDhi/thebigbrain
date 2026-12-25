#!/usr/bin/env sh
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec node "$repo/node_modules/tsx/dist/cli.mjs" "$repo/src/cli/index.ts" uninstall-hooks "$@"
