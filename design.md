# Design: claude-exmode

## Problem

When working in a Claude Code session, you reach a decision point — two plausible approaches, no way to know which is better without trying both. Today you either pick one and `/rewind` if it fails (serial, slow), manually set up parallel worktrees (tedious), or just guess. None let you stay in your session and say "try both, show me what happens."

claude-exmode ships as a **Claude Code plugin** — installable by any Claude Code user, no external dependencies beyond the Agent SDK.

## Concept

"Experiment with prompts." User describes two approaches, claude-exmode forks the session into two parallel worktrees, runs both via the Agent SDK, presents a live comparison, and merges the winner back — all within a single interactive TUI that takes over the terminal while `$EDITOR` has control.

The user's main Claude Code session never does the work. It dispatches, waits, and resumes with the winning code already merged and a context summary injected.

## Architecture Overview

A single TypeScript binary (`claude-exmode`) replaces `$EDITOR`. It operates in two modes:

- **Passthrough mode** (default): No marker file detected. Transparently exec the user's original editor. Indistinguishable from not having the plugin installed.
- **Fork mode**: Marker file exists. Enter fullscreen Ink TUI. Execute the full fork-compare-adopt lifecycle, then exit, writing a structured summary to the temp file Claude Code reads back.

```
User's Claude Code session
  │
  ├─ User invokes /exmode skill, describes two approaches
  ├─ Skill writes marker file + prompts, instructs user to press Ctrl+G
  │
  ├─ User presses Ctrl+G
  │   Claude Code suspends TUI, spawns $EDITOR (claude-exmode)
  │   claude-exmode gets full TTY control
  │
  │   ┌─────────────────────────────────────────────────┐
  │   │  claude-exmode TUI (Ink fullscreen)            │
  │   │                                                  │
  │   │  Phase 1: Prompt Review                          │
  │   │    Show prompts from marker, [e] edit, [Enter]   │
  │   │                                                  │
  │   │  Phase 2: Execution                              │
  │   │    Split-pane live streaming of both sessions     │
  │   │    via Agent SDK query() + forkSession            │
  │   │                                                  │
  │   │  Phase 3: Comparison                             │
  │   │    Stats table + diff view, pick winner           │
  │   │                                                  │
  │   │  Phase 4: Adoption                               │
  │   │    Git merge, summary generation                  │
  │   └─────────────────────────────────────────────────┘
  │
  ├─ claude-exmode writes summary to temp file, exits
  ├─ Claude Code resumes, reads summary as user's message
  ├─ Skill instructions prime Claude to interpret the summary
  └─ User continues with winning code merged and context preserved
```

### Why Full Orchestration in $EDITOR

Claude Code's Bash tool has no TTY — you cannot run interactive programs through it. The only path to TTY control is `chat:externalEditor` (Ctrl+G), which suspends Claude Code's TUI and hands the terminal to `$EDITOR`. This is the only window for:

- **Live monitoring**: Raw mode, alternate screen buffer, real-time streaming
- **Interactive control**: User picks winner, can abort, can edit prompts
- **No timeout**: Unlike Bash tool's 10-minute limit, `$EDITOR` runs as long as needed
- **Clean UX**: The entire fork-compare-adopt flow feels like one cohesive tool

## Plugin Structure

```
claude-exmode/
├── .claude-plugin/
│   └── plugin.json              # Plugin manifest
├── hooks/
│   └── hooks.json               # SessionStart hook definition
├── skills/
│   └── fork/
│       └── SKILL.md             # /exmode skill — conversational prompt collection
├── scripts/
│   └── session-start.sh         # Hook: save original $EDITOR, install proxy
├── src/
│   ├── index.tsx                # Entry point: mode detection, passthrough vs fork
│   ├── app.tsx                  # Root Ink <App> component, phase state machine
│   ├── agent/
│   │   └── fork-session.ts      # query() wrapper, streaming event consumption
│   ├── components/
│   │   ├── prompt-review.tsx    # Phase 1: prompt display, edit shortcut
│   │   ├── execution.tsx        # Phase 2: split-pane session streaming
│   │   ├── session-stream.tsx   # Single session log viewer
│   │   ├── comparison.tsx       # Phase 3: stats table + diff view
│   │   ├── adoption.tsx         # Phase 4: merge progress + summary
│   │   ├── split-pane.tsx       # Flexbox two-column layout
│   │   ├── stats-bar.tsx        # Bottom bar with metrics
│   │   └── key-hint.tsx         # Contextual keyboard shortcut hints
│   ├── git/
│   │   ├── worktree.ts          # Create/remove worktrees
│   │   ├── merge.ts             # Three-tier merge strategy
│   │   ├── diff.ts              # Collect diff stats between branches
│   │   └── temp-commit.ts       # Create/reset temporary commits
│   ├── marker/
│   │   └── protocol.ts          # Read/write/delete marker file, stale detection
│   ├── summary/
│   │   └── builder.ts           # Build structured summary for parent session
│   └── util/
│       └── cleanup.ts           # Orphaned worktree detection and removal
├── package.json
└── tsconfig.json
```

## The claude-exmode Binary

### Entry Point (`src/index.tsx`)

```
argv[1] = /tmp/claude-code-editor-XXXX.md   (temp file from Claude Code)

1. Check for marker file at .claude-exmode-active.json (project root)
2. If no marker or stale (>1 hour old):
     execSync(originalEditor, argv[1], { stdio: 'inherit' })   ← passthrough
3. If marker exists and fresh:
     Read marker (session ID, prompts, project dir, branch)
     Delete marker (prevent double-invocation)
     Enter fullscreen Ink app
     On exit: write summary to argv[1]
```

### Lifecycle

1. **Plugin install**: `plugin.json` registers the `SessionStart` hook and `/exmode` skill
2. **Session start**: Hook script saves original `$EDITOR`, sets `EDITOR=claude-exmode`, exports session metadata as env vars
3. **User invokes `/exmode`**: Skill collects two approach descriptions conversationally, writes marker file, tells user to press Ctrl+G
4. **Ctrl+G**: Claude Code suspends, spawns claude-exmode with a temp file
5. **Fork mode**: TUI takes over — phases 1 through 4
6. **Exit**: Summary written to temp file, process exits, Claude Code resumes

### Environment Variables (set by SessionStart hook)

| Variable | Purpose |
|----------|---------|
| `CLAUDE_EXMODE_ORIGINAL_EDITOR` | User's real editor for passthrough mode |
| `CLAUDE_EXMODE_SESSION_ID` | Parent session ID for `forkSession` |
| `CLAUDE_EXMODE_PROJECT_DIR` | Project root (cwd for worktrees) |

The hook writes these to `$CLAUDE_ENV_FILE`, which Claude Code sources into its environment.

## TUI Design

Ink v6 + `fullscreen-ink` for alternate screen buffer. React 18 components. `@inkjs/ui` for spinners and text input.

### Component Tree

```
<FullScreen>
  <App phase={phase}>
    {phase === 'review'    && <PromptReview prompts={prompts} onSubmit onEdit />}
    {phase === 'executing' && <Execution sessions={[a, b]} onComplete />}
    {phase === 'comparing' && <Comparison results={[a, b]} onPick />}
    {phase === 'adopting'  && <Adoption winner={picked} onDone />}
    <KeyHint phase={phase} />
  </App>
</FullScreen>
```

### Phase 1: Prompt Review

Displays prompts collected by the `/exmode` skill. Two bordered boxes side by side (blue for A, green for B) via `<SplitPane>`.

**Keys**: `e` opens vim with split panes (`vim -O promptA.md promptB.md`) for editing. `Enter` proceeds to execution. `Esc` aborts (writes empty file, clean exit).

Opening vim: Exit alternate screen buffer, spawn vim with `stdio: 'inherit'`, re-enter alternate screen on return. This avoids raw mode conflicts (Ink issue #378).

**Future**: Explore embedded vim or TUI text editor within Ink for a seamless experience.

### Phase 2: Execution

Split-pane with two `<SessionStream>` components, each consuming an Agent SDK async generator via `useEffect`. Shows scrolling log of assistant text content (last ~20 visible lines, 50 buffered).

Bottom `<StatsBar>` shows live metrics per session: token count, cost, turns.

**Keys**: `Ctrl+C` interrupts both sessions (calls `session.interrupt()`), proceeds to comparison with whatever completed.

### Phase 3: Comparison

Split-pane with two `<DiffView>` components showing `git diff --stat` and key changed files. `<StatsBar>` in comparison mode:

```
┌──────────────┬──────────────────┬──────────────────┐
│ Metric       │ Approach A       │ Approach B       │
├──────────────┼──────────────────┼──────────────────┤
│ Status       │ ✓ completed      │ ✓ completed      │
│ Turns        │ 14               │ 11               │
│ Duration     │ 2m 34s           │ 1m 48s           │
│ Cost         │ $1.23            │ $0.87            │
│ Files changed│ 8                │ 5                │
│ Diff size    │ +142 / -38       │ +87 / -22        │
│ Tests        │ ✓ pass           │ ✓ pass           │
└──────────────┴──────────────────┴──────────────────┘
```

**Keys**: `a` picks A, `b` picks B, `Esc` aborts (no adoption, writes comparison-only summary).

### Phase 4: Adoption

Shows `<Spinner>` with merge progress. Displays merge output. On completion, builds summary, writes to temp file, exits fullscreen.

## Agent SDK Integration

### Package

`@anthropic-ai/claude-agent-sdk` (npm). The SDK provides `query()` which returns an async generator streaming `SDKMessage` objects.

### Forked Session Wrapper (`src/agent/exmode-session.ts`)

```typescript
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';

interface ForkConfig {
  prompt: string;
  parentSessionId: string;
  cwd: string;               // worktree path
  label: 'A' | 'B';
}

async function* runForkedSession(config: ForkConfig): AsyncGenerator<SDKMessage> {
  const session = query({
    prompt: config.prompt,
    options: {
      resume: config.parentSessionId,
      forkSession: true,
      cwd: config.cwd,
      permissionMode: 'acceptEdits',
      includePartialMessages: true,
    },
  });

  for await (const message of session) {
    yield message;
  }
}
```

### Key `query()` Options

| Option | Value | Purpose |
|--------|-------|---------|
| `resume` | Parent session ID | Fork inherits parent's full context |
| `forkSession` | `true` | Creates new session ID, doesn't modify parent |
| `cwd` | Worktree path | Agent works in isolated worktree |
| `permissionMode` | `'acceptEdits'` | Auto-approve file edits in isolated worktree |
| `includePartialMessages` | `true` | Enable streaming for live TUI updates |

### Concurrent Sessions

Both sessions run via `Promise.all()` consuming two async generators simultaneously. Each feeds events into separate React state variables driving separate TUI panes.

```typescript
// In Execution phase component
const [sessA] = useState(() => runForkedSession(configA));
const [sessB] = useState(() => runForkedSession(configB));

// Each <SessionStream> consumes its generator in useEffect
```

### SDKMessage Types

| Type | When | Data |
|------|------|------|
| `system` (subtype `init`) | Session start | `session_id`, `cwd`, `tools`, `model` |
| `assistant` | Complete response | Content blocks (text, tool_use, tool_result) |
| `stream_event` | Partial streaming | `content_block_delta` with incremental text |
| `result` | Session end | `session_id`, `duration_ms`, `num_turns`, `total_cost_usd`, usage |

### Interruption

Call `session.interrupt()` on the Query object. The SDK emits a result message with `subtype: 'error_interrupted'`. The session's partial work remains in the worktree for comparison.

### Query Object Control Methods

The `Query` object returned by `query()` extends `AsyncGenerator<SDKMessage>` with:
- `interrupt()` — stop the session
- `rewindFiles()` — revert file changes (not used here)
- `setPermissionMode()` — change permission level mid-session

## Git Workflow

### Dirty State: Temp Commit

Before forking, any uncommitted changes must be captured so worktrees inherit them.

**Why not stash**: `git stash` removes changes from the working tree. Worktrees created from HEAD won't include them. `git stash pop` after adoption may conflict with merged changes.

**Temp commit approach**:

```
1. Before forking:
   git add -A
   git commit -m "claude-exmode: temp commit (will be reset)"
   # HEAD now includes all uncommitted work

2. Create worktrees from HEAD:
   git worktree add -b exmode/<id>/a /tmp/.../a HEAD
   git worktree add -b exmode/<id>/b /tmp/.../b HEAD
   # Both worktrees start with the user's full working state

3. After adoption (merge winner):
   git reset --soft HEAD~1
   # Undoes the temp commit, preserving the merge on top
   # User's working tree is back to "uncommitted" state plus winner's changes
```

### Worktree Management

**Base directory**: `/tmp/claude-exmode-worktrees/`

**Branch naming**: `exmode/<parent-session-short-id>/<a|b>-<timestamp>`
Example: `exmode/a3f8c2d1/a-1740422400000`

**Creation**: `execFileSync('git', ['worktree', 'add', '-b', branch, path, 'HEAD'])`

**Cleanup** (both success and failure):
```
git worktree remove --force <path>   # for each worktree
git branch -D <branch>               # for each branch
git worktree prune                   # final cleanup
```

All cleanup operations are best-effort (wrapped in try/catch, errors logged but not thrown).

### Merge Strategy

Three-tier, from safest to most aggressive:

1. **Fast-forward**: `git merge --ff-only <winner-branch>`
   Clean history, only works if parent branch hasn't moved.

2. **Regular merge**: `git merge <winner-branch> -m "Merge exmode winner: <label>"`
   Creates a merge commit. Works when parent has moved.

3. **Abort on conflict**: `git merge --abort`
   Report conflicting files in the summary. User resolves manually with Claude's help.

### Temp Commit Reset

After merge succeeds, `git reset --soft HEAD~1` undoes the temp commit. The reset target is the temp commit, not the merge — the merge result stays in the working tree as staged changes. (Note: exact reset semantics need validation — see Open Questions.)

## Data Flow

End-to-end sequence:

```
User                  Claude Code           /exmode skill          claude-exmode
 │                        │                      │                      │
 │  "try approach A       │                      │                      │
 │   and approach B"      │                      │                      │
 │───────────────────────>│                      │                      │
 │                        │  invoke /exmode        │                      │
 │                        │─────────────────────>│                      │
 │                        │                      │                      │
 │                        │  collect prompts     │                      │
 │                        │  conversationally    │                      │
 │                        │<────────────────────>│                      │
 │                        │                      │                      │
 │                        │  write marker file   │                      │
 │                        │  + prompt files       │                      │
 │                        │                      │                      │
 │                        │  "Press Ctrl+G"      │                      │
 │                        │<─────────────────────│                      │
 │                        │                      │                      │
 │  Ctrl+G               │                      │                      │
 │───────────────────────>│                      │                      │
 │                        │  suspend TUI         │                      │
 │                        │  spawn $EDITOR       │                      │
 │                        │─────────────────────────────────────────────>│
 │                        │                      │                      │
 │                        │                      │  read marker         │
 │                        │                      │  enter fullscreen    │
 │                        │                      │                      │
 │  ┌─────────────────────────────────────────── │  Phase 1: Review     │
 │  │ Review prompts, [e] to edit, [Enter]       │                      │
 │  └─────────────────────────────────────────── │                      │
 │                        │                      │                      │
 │                        │                      │  temp commit         │
 │                        │                      │  create worktrees    │
 │                        │                      │  query() × 2        │
 │                        │                      │                      │
 │  ┌─────────────────────────────────────────── │  Phase 2: Execution  │
 │  │ Live streaming of both sessions            │  (Agent SDK)         │
 │  └─────────────────────────────────────────── │                      │
 │                        │                      │                      │
 │                        │                      │  collect diffs       │
 │                        │                      │  run tests           │
 │                        │                      │                      │
 │  ┌─────────────────────────────────────────── │  Phase 3: Comparison │
 │  │ Stats table, diff view, pick [a] or [b]   │                      │
 │  └─────────────────────────────────────────── │                      │
 │                        │                      │                      │
 │                        │                      │  merge winner        │
 │                        │                      │  reset temp commit   │
 │                        │                      │  clean up worktrees  │
 │                        │                      │  build summary       │
 │                        │                      │                      │
 │  ┌─────────────────────────────────────────── │  Phase 4: Adoption   │
 │  │ Merge progress, done                       │                      │
 │  └─────────────────────────────────────────── │                      │
 │                        │                      │                      │
 │                        │                      │  write summary to    │
 │                        │                      │  temp file, exit     │
 │                        │<─────────────────────────────────────────────│
 │                        │                      │                      │
 │                        │  resume TUI          │                      │
 │                        │  read temp file      │                      │
 │                        │  (summary becomes    │                      │
 │                        │   user's message)    │                      │
 │                        │                      │                      │
 │                        │  skill instructions  │                      │
 │                        │  interpret summary   │                      │
 │                        │                      │                      │
 │  "Approach B adopted.  │                      │                      │
 │   Here's what it did…" │                      │                      │
 │<───────────────────────│                      │                      │
```

## Marker File Protocol

### Path

`.claude-exmode-active.json` (in the project root directory)

Project-local rather than `/tmp/` so multiple projects can have independent experiments, and the marker is discoverable via the project's `CLAUDE_EXMODE_PROJECT_DIR`.

### Schema

```typescript
interface MarkerFile {
  version: 1;
  created_at: string;             // ISO 8601
  parent_session_id: string;      // from CLAUDE_EXMODE_SESSION_ID env var
  project_dir: string;            // absolute path to project root
  current_branch: string;         // git branch at time of /exmode invocation
  has_uncommitted: boolean;       // whether working tree was dirty
  prompts: {
    a: string;                    // approach A prompt text
    b: string;                    // approach B prompt text
  };
  options?: {
    auto_approve?: boolean;       // default true for worktree-isolated sessions
    test_command?: string;        // e.g. "npm test"
    max_turns?: number;           // limit per forked session
    max_budget_usd?: number;      // cost cap per session
  };
}
```

### Lifecycle

| Event | Actor | Action |
|-------|-------|--------|
| Created | `/exmode` skill (Claude writes via Write tool) | JSON written to `.claude-exmode-active.json` in project root |
| Read | `claude-exmode` on startup | Parse, validate version, check staleness |
| Deleted | `claude-exmode` immediately after reading | Prevent double-invocation from repeated Ctrl+G |
| Stale detection | `claude-exmode` on startup | If `created_at` > 1 hour ago, ignore and enter passthrough |

### Why a Marker File (not env vars)

- Structured data: JSON carries prompts, options, and metadata
- Decoupled: Skill writes it, binary reads it — no need for env var plumbing between them
- Debuggable: Can inspect the file manually
- Stale detection: Timestamp enables ignoring orphaned markers

## Comparison & Adoption

### Diff Collection (`src/git/diff.ts`)

After both sessions complete:

```typescript
interface DiffStats {
  filesChanged: number;
  insertions: number;
  deletions: number;
  diffStat: string;         // git diff --stat output
  changedFiles: string[];   // list of changed file paths
}
```

Collected via `git diff --stat HEAD...<branch>` and `git diff --name-only HEAD...<branch>` for each worktree's branch.

### Optional Test Execution

If `options.test_command` is set in the marker file, run it in each worktree with a 2-minute timeout. Capture exit code and truncated output.

### Summary Builder (`src/summary/builder.ts`)

Produces a structured markdown summary written to Claude Code's temp file. This becomes the user's "message" when Claude Code resumes.

```markdown
## Fork-and-Compare Result

**Winner: Approach B** (adopted via merge)

### What Approach B Did
- Refactored the auth module to use middleware pattern
- Added 3 new test files covering edge cases
- Updated API routes to use new middleware

### What Approach A Did (not adopted)
- Rewrote auth module from scratch using decorators
- Larger diff, more files changed

### Diff Summary (Adopted)
8 files changed, +87 insertions, -22 deletions
Key files: src/auth/middleware.ts, src/routes/api.ts, tests/auth.test.ts

### Adoption Status
Merged via fast-forward. No conflicts.

### Session Stats
| Metric | A | B (winner) |
|--------|---|------------|
| Turns | 14 | 11 |
| Cost | $1.23 | $0.87 |
| Duration | 2m 34s | 1m 48s |

### Context for Continuation
The winning session forked from your current conversation and worked in an isolated
worktree. Its code changes are now merged into your branch. The session explored
[brief description of approach]. You can continue building on this work.
```

### Skill Instructions for Interpretation

The `/exmode` skill's `SKILL.md` instructs Claude to:
- Recognize summaries starting with `## Fork-and-Compare Result`
- Acknowledge which approach won and summarize what it did
- Note key files changed so the user knows what to review
- Help resolve merge conflicts if the summary reports any
- **Not re-do the work** — code changes are already applied to the working tree

## Error Handling

### Error Categories

| Error | Response |
|-------|----------|
| Marker file missing/stale | Passthrough to original editor |
| Parent session ID unavailable | Show error in TUI, offer to run fresh sessions (no fork context) |
| Git worktree creation fails | Show error, suggest causes (detached HEAD, unclean state), clean exit |
| Agent SDK auth failure | Show "API key not configured" in session pane; other session continues |
| One session errors, other succeeds | Mark errored session as failed in comparison, let user pick the successful one |
| Both sessions error | Show both errors, write error summary to temp file, clean exit |
| Merge conflict | Abort merge, report conflicting files in summary, user resolves with Claude |
| User Ctrl+C during execution | Interrupt both sessions, proceed to comparison with partial results |
| User Esc at any phase | Clean up worktrees, delete marker, write empty/abort summary, exit |

### Signal Handling

Register handlers for `SIGINT` and `SIGTERM`:
1. If sessions are running, call `interrupt()` on both
2. Remove worktrees (best-effort)
3. Delete marker file
4. `process.exit(1)`

`uncaughtException` handler: log error, attempt cleanup, exit.

### Crash Recovery (`src/util/cleanup.ts`)

On every startup (before mode detection):
1. Scan `/tmp/claude-exmode-worktrees/` for directories
2. For each, check age — if older than 2 hours, it's orphaned
3. Attempt `git worktree remove --force`, falling back to `fs.rmSync(..., { recursive: true })`
4. Attempt `git branch -D` for corresponding branches
5. Run `git worktree prune` in the project dir

All best-effort — errors logged, never thrown. User is never blocked by cleanup.

## Open Questions & Risks

### Must Validate Before Building (Phase 0)

| # | Question | Severity | How to Test |
|---|----------|----------|-------------|
| 1 | Does `$EDITOR` set via `CLAUDE_ENV_FILE` in SessionStart actually affect Ctrl+G? Claude Code may auto-detect IDEs and ignore it (GitHub issue #18990). | **Critical** | Write a SessionStart hook that sets `EDITOR` to a test script. Press Ctrl+G. See what launches. |
| 2 | Does `forkSession: true` with `resume` in the Agent SDK create an independent session that inherits parent context? | **Critical** | Write a script that calls `query({ prompt: "what files did we discuss?", options: { resume: sessionId, forkSession: true } })` and check if it has parent context. |
| 3 | Can two `query()` calls run concurrently in one Node.js process? | **High** | Call `query()` twice with `Promise.all()`, stream both, see if events interleave correctly or if there's global state corruption. |
| 4 | Does `$EDITOR` process have a timeout? How long before Claude Code kills it? | **High** | Set `EDITOR` to a script that sleeps for 10 min, 30 min, 1 hour. See when Claude Code gives up. |

### Architecture Risks

| # | Risk | Severity | Mitigation |
|---|------|----------|------------|
| 5 | `CLAUDE_SESSION_ID` may not be available in SessionStart hook env | Medium | Fall back to reading `.claude/` session files, or prompt user |
| 6 | Ink/fullscreen-ink terminal state conflict with Claude Code's terminal state | Medium | Claude Code should fully release the terminal for `$EDITOR`; test with a basic Ink app first |
| 7 | Temp commit reset semantics after merge may not work as expected | Medium | Test the exact `git reset --soft HEAD~1` behavior after a merge commit on top of a temp commit |
| 8 | Agent SDK streaming events may not include enough detail for useful live display | Low | Fall back to showing turn count + spinner if text content isn't streamed |
| 9 | Plugin distribution: shipping a compiled Node.js binary in a Claude Code plugin | Low | May need `tsx` as runtime dependency, or esbuild single-file bundle with shebang |

### Deferred (Out of Scope for V1)

- **Multi-agent support**: Extensible later by abstracting session spawning behind an interface. The current design is Claude-only.
- **N-way comparison**: Pairwise only for V1. Tournament bracket model for 3+ approaches is future work.
- **Embedded text editor**: V1 uses vim via subprocess for prompt editing. Ink-native editor is future work.
- **Altaloop integration**: Logging fork results to analytics backend is future work.

## Implementation Sequencing

### Phase 0: Validation Experiments

**Before writing any production code.** Each experiment is a standalone throwaway script.

1. **$EDITOR override test**: Minimal SessionStart hook + test script. Does Ctrl+G launch our script? <- yes this is confirmed

2. **Agent SDK forkSession test**: Script that calls `query()` with `resume` + `forkSession: true`. Does it inherit context? <- why not, we can certainly test this though

3. **Concurrent query() test**: Two `query()` calls via `Promise.all()`. Do events interleave correctly?, I feel pretty comfortable that we can spin up multiple claude code sessions via the claude agent SDK

4. **$EDITOR lifetime test**: Script that sleeps. How long before Claude Code times out? <- I don't think claude code should have a timeout on it since this is human in the loop interaction

5. **Ink in $EDITOR test**: Minimal fullscreen Ink app spawned as `$EDITOR`. Does it render? Does Claude Code read the temp file on exit? <- this technical needs the phase 1 ink app to validate, for now let's not worry about it.


### Phase 1: Skeleton

1. Plugin scaffolding: `plugin.json`, `hooks.json`, `session-start.sh`
2. Passthrough mode: Read original editor from env, `execSync` with `stdio: 'inherit'`
3. Marker file protocol: Write/read/delete/stale detection
4. Minimal Ink app: Fullscreen, writes "hello world" to temp file, exits
5. `/exmode` skill: Basic SKILL.md that writes marker and instructs Ctrl+G
6. **End-to-end test**: `/exmode` → marker → Ctrl+G → Ink app → Claude reads "hello world"

### Phase 2: Prompt Review

1. `<SplitPane>` component
2. `<PromptReview>` phase: Display prompts from marker, `e` to edit in vim, `Enter` to proceed
3. **Test**: User can review and edit prompts in the TUI

### Phase 3: Execution

1. `src/git/temp-commit.ts`: Create and reset temp commits
2. `src/git/worktree.ts`: Create worktrees from HEAD
3. `src/agent/exmode-session.ts`: `query()` wrapper with `forkSession`
4. `<SessionStream>` component: Consume async generator, display scrolling log
5. `<Execution>` phase: Wire two sessions into split pane
6. `<StatsBar>`: Live metrics from SDKMessage events
7. **Test**: Two sessions run in parallel, output streams live to TUI

### Phase 4: Comparison & Adoption

1. `src/git/diff.ts`: Collect diff stats between branches
2. `src/git/merge.ts`: Three-tier merge strategy
3. `<Comparison>` phase: Stats table + diff view, pick winner
4. `<Adoption>` phase: Merge progress, summary generation
5. `src/summary/builder.ts`: Structured markdown summary
6. **Test**: Full end-to-end fork-compare-adopt cycle

### Phase 5: Polish

1. Error handling for all failure modes
2. Crash recovery: orphaned worktree cleanup on startup
3. Signal handlers: SIGINT, SIGTERM
4. Optional test command execution
5. Skill instructions refinement for summary interpretation
6. Edge cases: empty diffs, one-sided failures, user abort at each phase
