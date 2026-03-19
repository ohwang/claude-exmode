# Design Decision Log

Key architectural decisions and the reasoning behind them.

## Why $EDITOR for orchestration

Claude Code's Bash tool has no TTY — you cannot run interactive programs through it. The only path to TTY control is `chat:externalEditor` (Ctrl+G), which suspends Claude Code's TUI and hands the terminal to `$EDITOR`. This gives us:

- **Live monitoring**: Raw mode, alternate screen buffer, real-time streaming
- **Interactive control**: User picks winner, can abort, can edit prompts
- **No timeout**: Unlike Bash tool's 10-minute limit, `$EDITOR` runs as long as needed
- **Clean UX**: The entire experiment flow feels like one cohesive tool

The binary operates in two modes. When no experiment is active, it passes through to the user's real editor — indistinguishable from not having the plugin installed.

## Why a marker file (not env vars)

The `/exmode` skill and the `claude-exmode` binary communicate via `.claude-exmode-active.json` in the project root.

- **Structured data**: JSON carries prompts, options, and metadata — too complex for env vars
- **Decoupled**: Skill writes it, binary reads it — no need for env var plumbing between them
- **Debuggable**: Can inspect the file manually during development
- **Stale detection**: Timestamp enables ignoring orphaned markers (>1 hour = stale)
- **Multi-project**: Project-local path means multiple projects can have independent experiments

## Why temp commits (not git stash)

Before forking, uncommitted changes must be captured so worktrees inherit them.

`git stash` removes changes from the working tree. Worktrees created from HEAD won't include them, and `git stash pop` after adoption may conflict with merged changes.

Temp commit approach:
1. `git add -A && git commit` before forking — HEAD now includes all uncommitted work
2. Worktrees are created from HEAD, so both start with the user's full working state
3. After adoption, `git reset --soft HEAD~1` undoes the temp commit while preserving the merge

## Why three-tier merge strategy

Merge the winner back from safest to most aggressive:

1. **Fast-forward**: `git merge --ff-only` — clean history, only works if parent branch hasn't moved
2. **Regular merge**: `git merge -m "..."` — creates a merge commit, works when parent has moved
3. **Abort on conflict**: `git merge --abort` — report conflicting files in the summary, user resolves with Claude's help

This avoids surprising the user with conflict resolution inside the TUI.

## Future ideas (not yet implemented)

- **Test command execution**: Run a test command in each worktree after sessions complete, surface pass/fail in the comparison view
- **N-way comparison**: Tournament bracket model for 3+ prompts
- **Cost budgeting**: Enforce `max_budget_usd` cap per forked session
