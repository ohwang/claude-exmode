# Roadmap

## Phase 0: Validation Experiments

- [x] `$EDITOR` override test — confirm SessionStart hook can set `$EDITOR` and Ctrl+G launches our script
- [x] Agent SDK `forkSession` test — verify `query()` with `resume` + `forkSession: true` inherits parent context
- [x] Concurrent `query()` test — two `query()` calls via `Promise.all()` stream events correctly
- [x] `$EDITOR` lifetime test — confirm Claude Code has no timeout on the editor process
- [x] Ink in `$EDITOR` test — fullscreen Ink app renders correctly when spawned as `$EDITOR`, Claude Code reads temp file on exit

## Phase 1: Skeleton

- [x] Plugin scaffolding — `plugin.json`, `hooks.json`, `session-start.sh`
- [x] Build system — esbuild bundling with shebang, executable output, watch mode
- [x] Passthrough mode — read original editor from env, `spawnSync` with `stdio: 'inherit'`
- [x] Marker file protocol — write/read/delete/stale detection (`src/marker/protocol.ts`)
- [x] Minimal Ink app — fullscreen TUI displaying marker data, placeholder summary output
- [x] `/exmode` skill — `SKILL.md` that collects prompts, writes marker, instructs Ctrl+G
- [x] Orphaned worktree cleanup on startup (`src/util/cleanup.ts`)
- [x] Editor spawning utility with `shell-quote` parsing (`src/util/spawn-editor.ts`)
- [x] End-to-end smoke test — `/exmode` → marker → Ctrl+G → Ink app → Claude reads summary

## Phase 2: Prompt Review

- [x] `<SplitPane>` component — flexbox two-column layout (`src/components/split-pane.tsx`)
- [x] `<PromptReview>` phase — display prompts from marker in bordered boxes (blue A, green B) (`src/components/prompt-review.tsx`)
- [x] Prompt editing — `e` opens vim with split panes (`vim -O promptA.md promptB.md`) (`src/util/edit-prompts.ts`)
- [x] Phase wiring — `Enter` proceeds to execution, `Esc` aborts with clean exit (phase state machine in `src/app.tsx`)
- [x] `<KeyHint>` component — contextual keyboard shortcut hints per phase (`src/components/key-hint.tsx`)
- [ ] Integration test — user can review and edit prompts in the TUI

## Phase 3: Execution

- [x] Temp commit logic — create and reset temp commits to capture dirty state (`src/git/temp-commit.ts`)
- [x] Worktree management — create worktrees from HEAD, branch naming, cleanup (`src/git/worktree.ts`)
- [x] Agent SDK wrapper — `query()` with `forkSession`, streaming event consumption (`src/agent/fork-session.ts`)
- [x] `<SessionStream>` component — consume async generator, display scrolling log (last ~20 lines)
- [x] `<Execution>` phase — split-pane with two `<SessionStream>` components
- [x] `<StatsBar>` component — live metrics per session (tokens, cost, turns, duration)
- [x] Ctrl+C interruption — call `session.interrupt()` on both sessions, proceed to comparison
- [ ] Integration test — two sessions run in parallel, output streams live to TUI

## Phase 4: Comparison & Adoption

- [x] Diff collection — `git diff --stat` and `--name-only` between branches (`src/git/diff.ts`)
- [x] Three-tier merge strategy — fast-forward → regular merge → abort on conflict (`src/git/merge.ts`)
- [x] `<Comparison>` phase — stats table + diff view, `a`/`b` to pick winner (`src/components/comparison.tsx`)
- [x] `<Adoption>` phase — merge, temp commit reset, cleanup (`src/app.tsx`)
- [x] Summary builder — structured markdown for parent session (`src/summary/builder.ts`)
- [x] Skill interpretation — Claude recognizes `## Fork-and-Compare Result` and acts on it (already in SKILL.md)
- [ ] Integration test — full end-to-end fork-compare-adopt cycle

## Phase 5: Polish

- [x] Error handling for all failure modes (auth failure, worktree creation, one-sided errors)
- [x] Signal handlers — `SIGINT`, `SIGTERM` with cleanup via `signal-cleanup.ts` registry
- [x] Crash recovery — orphaned worktree detection and removal on startup (`src/util/cleanup.ts`)
- [ ] Optional test command execution in each worktree with timeout
- [x] Skill instructions refinement for summary interpretation (SKILL.md covers all cases)
- [x] Edge cases — empty diffs, one-sided failures, user abort at each phase
- [x] `<KeyHint>` component — contextual keyboard shortcut hints per phase

## Phase 6: AI Judge

- [x] Judge session launcher — `src/agent/judge-session.ts` builds rich prompt with both prompts, outputs, diffs, worktree paths
- [x] Judge view component — `src/components/judge-view.tsx` streams judge analysis with recommendation extraction
- [x] Phase integration — `[J]` from comparison launches judge, returns to comparison with recommendation banner
- [x] Summary integration — judge reasoning included in adoption summary for parent session context

## Future / Out of Scope for V1

- [ ] N-way comparison — tournament bracket model for 3+ approaches
- [x] Embedded text editor — Ink-native editor instead of shelling out to vim
- [ ] Multi-agent support — abstract session spawning behind an interface
- [ ] Cost budgeting — enforce `max_budget_usd` cap per forked session
- [ ] Analytics integration — log fork results to external backend

