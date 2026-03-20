# claude-exmode

Claude Code plugin for A/B experiments — fork two parallel sessions in isolated git worktrees, compare results side-by-side, and merge the winner.

## Commands

```bash
npm run build          # esbuild → dist/
npm run dev            # watch mode
npm test               # vitest (single run)
npm run test:watch     # vitest (watch mode)
npm run lint           # biome check
npm run lint:fix       # biome check --write
npm run format         # biome format --write
npm run typecheck      # tsc --noEmit
```

## Testing locally

```bash
npm run cli -- edit [file]                          # test neovim editor
npm run cli -- zen-edit [file]                      # test zen-mode editor
npm run cli -- review                               # test two-prompt review UI
npm run cli -- review --prompts "prompt A" "prompt B"
claude --plugin-dir /path/to/claude-exmode          # install as plugin
```

## Code style (enforced by Biome)

- Double quotes, semicolons, trailing commas
- 2-space indent, 100-char line width
- Pre-commit hook runs `biome check --write` on staged .ts/.tsx files

## Architecture

```
src/
  index.tsx              # /exmode skill entrypoint
  app.tsx                # orchestration & phase management
  agent/                 # Claude Agent SDK session launchers (fork, judge, combine)
  components/            # Ink (React terminal UI) components
  git/                   # worktree creation, stash, diff, merge (three-tier: ff → merge → abort)
  hooks/                 # React hooks (use-orchestrator state machine, use-stream-consumer)
  marker/                # inter-process marker file protocol (.claude-exmode-active.json)
  stream/                # SDK message text extraction
  summary/               # markdown result builder
  util/                  # logger, ANSI helpers, cleanup, signal handlers
skills/exmode/SKILL.md   # /exmode skill definition (instructs Claude Code how to invoke the plugin)
hooks/hooks.json         # Claude Code hooks (session-start sets env vars)
```

## Key patterns

- **Ink + React 19** for all terminal UI — components in `src/components/`, hooks in `src/hooks/`
- **Git worktrees** isolate each experiment branch; created in `src/git/worktree.ts`
- **Three-tier merge**: fast-forward → regular merge → abort on conflict (`src/git/merge.ts`)
- **Git stash** (not temp commits) preserves uncommitted changes for worktrees
- **Marker file protocol** decouples the skill from the binary — skill writes JSON, binary reads it
- **$EDITOR escape hatch**: the plugin launches via Ctrl+G (external editor) for TTY control
- **Structured logging** to `~/.claude-exmode/logs/exmode.log` via `src/util/logger.ts`
- **Best-effort cleanup**: always register signal handlers; catch and log errors rather than crashing
