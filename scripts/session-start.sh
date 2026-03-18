#!/usr/bin/env bash
# SessionStart hook for claude-exmode
# Exports session metadata for the /exmode skill and binary.

set -euo pipefail

# Guard: need CLAUDE_ENV_FILE to export env vars
if [ -z "${CLAUDE_ENV_FILE:-}" ]; then
  exit 0
fi

# Read hook input JSON from stdin
INPUT="$(cat)"

# Extract session_id and cwd from hook input
SESSION_ID="$(echo "$INPUT" | jq -r '.session_id // empty')"
CWD="$(echo "$INPUT" | jq -r '.cwd // empty')"

# Write exports to CLAUDE_ENV_FILE
{
  echo "CLAUDE_EXMODE_SESSION_ID=${SESSION_ID}"
  echo "CLAUDE_EXMODE_PROJECT_DIR=${CWD}"
} >> "$CLAUDE_ENV_FILE"
