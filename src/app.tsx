import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { withFullScreen } from "fullscreen-ink";
import { Box, Text, useApp, useInput } from "ink";
import { NeovimEditor } from "neovim-ink";
import { useCallback, useRef, useState } from "react";
import { type CombineHandle, launchCombineSession } from "./agent/combine-session.js";
import { launchForkedSession, type SessionHandle } from "./agent/fork-session.js";
import { type JudgeHandle, launchJudgeSession } from "./agent/judge-session.js";
import { type CombineResult, CombineView } from "./components/combine-view.js";
import { Comparison } from "./components/comparison.js";
import { Diagnostic } from "./components/diagnostic.js";
import { Execution } from "./components/execution.js";
import { type JudgeResult, JudgeView } from "./components/judge-view.js";
import type { Phase } from "./components/key-hint.js";
import { KeyHint } from "./components/key-hint.js";
import { PromptReview } from "./components/prompt-review.js";
import type { SessionStats } from "./components/session-stream.js";
import { commitWorktreeChanges } from "./git/commit-worktree.js";
import { copyUntrackedFiles } from "./git/copy-untracked.js";
import { collectDiff, type DiffStats } from "./git/diff.js";
import { getHead, mergeWinner, softResetTo } from "./git/merge.js";
import { seedWorktreeFromStash, stashDirtyState, stashPop } from "./git/stash.js";
import { cleanupWorktrees, createWorktrees, type WorktreePair } from "./git/worktree.js";
import { useTerminalSize } from "./hooks/use-terminal-size.js";
import type { MarkerFile } from "./marker/protocol.js";
import { buildSummary } from "./summary/builder.js";
import { log } from "./util/logger.js";
import { registerCleanup } from "./util/signal-cleanup.js";

const EXMODE_DIR = join(homedir(), ".claude-exmode");

// --- Zen editor for prompt editing (separate fullscreen instance) ---

function ZenEditorApp({ filePath, title }: { filePath: string; title: string }) {
  const { exit } = useApp();
  const { width, height } = useTerminalSize();

  const borderOverhead = 2;
  const editorWidth = Math.floor(width * 0.75);
  const editorHeight = Math.floor(height * 0.75);
  const outerWidth = editorWidth + borderOverhead;
  const outerHeight = editorHeight + borderOverhead;
  const padTop = Math.max(0, Math.floor((height - outerHeight - 1) / 2));
  const padLeft = Math.max(0, Math.floor((width - outerWidth) / 2));

  return (
    <Box width={width} height={height} flexDirection="column">
      <Box height={padTop} />
      <Box>
        <Box width={padLeft} />
        <Box flexDirection="column">
          <Box height={1}>
            <Text bold color="cyan">
              {title}
            </Text>
            <Text dimColor> — :wq to save, :q! to cancel</Text>
          </Box>
          <Box
            borderStyle="round"
            borderColor="cyan"
            flexDirection="column"
            width={outerWidth}
            height={outerHeight}
          >
            <NeovimEditor
              width={editorWidth}
              height={editorHeight}
              config={{
                file: filePath,
                showChrome: false,
                nvimArgs: ["--clean"],
                onExit: () => exit(),
              }}
            />
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

// --- Exmode App (marker file exists) ---

/** Result from App — either a final summary, or a request to edit a prompt. */
type AppResult =
  | { type: "exit"; summary: string }
  | { type: "edit"; which: "a" | "b"; prompts: { a: string; b: string } };

interface AppProps {
  marker: MarkerFile;
  initialPrompts: { a: string; b: string };
  onResult: (result: AppResult) => void;
}

function App({ marker, initialPrompts, onResult }: AppProps) {
  const { exit } = useApp();

  const [phase, setPhase] = useState<Phase>("review");
  const [prompts, _setPrompts] = useState(initialPrompts);
  const [exited, setExited] = useState(false);

  // Execution state
  const [handleA, setHandleA] = useState<SessionHandle | null>(null);
  const [handleB, setHandleB] = useState<SessionHandle | null>(null);
  const worktreesRef = useRef<WorktreePair | null>(null);
  const hadStashRef = useRef(false);
  const stashPoppedRef = useRef(false);
  const cleanHeadShaRef = useRef("");
  const seedShaRef = useRef<string | undefined>(undefined);
  const deregisterCleanupRef = useRef<(() => void) | null>(null);

  // Comparison state
  const [finalStatsA, setFinalStatsA] = useState<SessionStats | null>(null);
  const [finalStatsB, setFinalStatsB] = useState<SessionStats | null>(null);
  const [diffA, setDiffA] = useState<DiffStats | null>(null);
  const [diffB, setDiffB] = useState<DiffStats | null>(null);

  // Judge state
  const [judgeHandle, setJudgeHandle] = useState<JudgeHandle | null>(null);
  const [judgeResult, setJudgeResult] = useState<JudgeResult | null>(null);

  // Combine state
  const [combineHandle, setCombineHandle] = useState<CombineHandle | null>(null);

  // Adoption state
  const [adoptionStatus, setAdoptionStatus] = useState<string>("");

  // Diagnostic overlay
  const [showDiagnostic, setShowDiagnostic] = useState(false);

  useInput((input, key) => {
    if (exited) return;

    // Toggle diagnostic overlay from any phase
    if (input === "D" && !showDiagnostic && phase !== "adopting") {
      setShowDiagnostic(true);
      return;
    }
    // When diagnostic is open, let the Diagnostic component handle all keys
    if (showDiagnostic) return;

    if (phase === "review") {
      if (key.return) {
        startExecution();
      } else if (key.escape) {
        setExited(true);
        onResult({ type: "exit", summary: "" });
        exit();
      } else if (input === "e") {
        setExited(true);
        onResult({ type: "edit", which: "a", prompts });
        exit();
      } else if (input === "E") {
        setExited(true);
        onResult({ type: "edit", which: "b", prompts });
        exit();
      }
    } else if (phase === "executing") {
      if (input === "c" && key.ctrl) {
        interruptSessions();
      }
    } else if (phase === "comparing") {
      if (input === "a") {
        adoptWinner("A");
      } else if (input === "b") {
        adoptWinner("B");
      } else if (input === "J") {
        startJudge();
      } else if (input === "C") {
        startCombine();
      } else if (key.escape) {
        cleanup();
        setExited(true);
        onResult({ type: "exit", summary: "" });
        exit();
      }
    } else if (phase === "judging") {
      if (input === "c" && key.ctrl) {
        interruptJudge();
      }
    } else if (phase === "combining") {
      if (input === "c" && key.ctrl) {
        interruptCombine();
      }
    }
  });

  function startExecution() {
    try {
      // Stash dirty state (if any) so worktrees are created from a clean HEAD.
      // Unlike the old temp-commit approach, this never modifies main's commit history.
      const stashResult = stashDirtyState(marker.project_dir);
      hadStashRef.current = stashResult.stashed;
      stashPoppedRef.current = false;
      cleanHeadShaRef.current = stashResult.headSha;

      const pair = createWorktrees(marker.project_dir, marker.parent_session_id);
      worktreesRef.current = pair;

      // Seed each worktree with the stashed dirty state so sessions start
      // with the user's WIP files. Record the seed SHA for diff baselines.
      if (stashResult.stashed) {
        seedWorktreeFromStash(pair.a.path);
        seedShaRef.current = seedWorktreeFromStash(pair.b.path);
      }

      // Restore dirty state on main immediately — main is back to its original state.
      // From here on, no stash cleanup is needed on abort/signal.
      if (stashResult.stashed) {
        stashPop(marker.project_dir);
        stashPoppedRef.current = true;
      }

      deregisterCleanupRef.current = registerCleanup(() => {
        if (worktreesRef.current) {
          cleanupWorktrees(marker.project_dir, worktreesRef.current);
          worktreesRef.current = null;
        }
        // If stash wasn't popped yet (crash during worktree seeding), restore it
        if (hadStashRef.current && !stashPoppedRef.current) {
          stashPop(marker.project_dir);
          stashPoppedRef.current = true;
        }
      });

      const a = launchForkedSession({
        prompt: prompts.a,
        parentSessionId: marker.parent_session_id,
        projectDir: marker.project_dir,
        worktreePath: pair.a.path,
        label: "A",
      });
      const b = launchForkedSession({
        prompt: prompts.b,
        parentSessionId: marker.parent_session_id,
        projectDir: marker.project_dir,
        worktreePath: pair.b.path,
        label: "B",
      });

      setHandleA(a);
      setHandleB(b);
      setPhase("executing");
    } catch (err) {
      deregisterCleanupRef.current?.();
      deregisterCleanupRef.current = null;
      if (worktreesRef.current) {
        cleanupWorktrees(marker.project_dir, worktreesRef.current);
      }
      if (hadStashRef.current && !stashPoppedRef.current) {
        stashPop(marker.project_dir);
        stashPoppedRef.current = true;
      }
      setExited(true);
      onResult({ type: "exit", summary: `Error starting execution: ${err}` });
      exit();
    }
  }

  function interruptSessions() {
    log.info("User interrupted execution (Ctrl+C) — interrupting both sessions");
    try {
      handleA?.query.interrupt();
    } catch (err) {
      log.warn(`Failed to interrupt session A: ${err}`);
    }
    try {
      handleB?.query.interrupt();
    } catch (err) {
      log.warn(`Failed to interrupt session B: ${err}`);
    }
  }

  function startJudge() {
    const pair = worktreesRef.current;
    if (!pair || !finalStatsA || !finalStatsB || !diffA || !diffB) {
      log.warn("startJudge: missing state — cannot launch judge");
      return;
    }

    log.info("Launching AI judge session");
    try {
      const handle = launchJudgeSession({
        parentSessionId: marker.parent_session_id,
        projectDir: marker.project_dir,
        promptA: prompts.a,
        promptB: prompts.b,
        statsA: finalStatsA,
        statsB: finalStatsB,
        diffA,
        diffB,
        worktreePathA: pair.a.path,
        worktreePathB: pair.b.path,
      });
      setJudgeHandle(handle);
      setPhase("judging");
    } catch (err) {
      log.error(`Failed to launch judge: ${err}`);
    }
  }

  function interruptJudge() {
    log.info("User interrupted judge session (Ctrl+C)");
    try {
      judgeHandle?.query.interrupt();
    } catch (err) {
      log.warn(`Failed to interrupt judge: ${err}`);
    }
  }

  function handleJudgeComplete(result: JudgeResult) {
    log.info(`Judge complete — recommendation=${result.recommendation}, error=${result.error}`);
    setJudgeResult(result);
    setPhase("comparing");
  }

  function startCombine() {
    const pair = worktreesRef.current;
    if (!pair || !finalStatsA || !finalStatsB || !diffA || !diffB) {
      log.warn("startCombine: missing state — cannot launch combine");
      return;
    }

    log.info("Launching combine session");
    try {
      const handle = launchCombineSession({
        parentSessionId: marker.parent_session_id,
        projectDir: marker.project_dir,
        promptA: prompts.a,
        promptB: prompts.b,
        statsA: finalStatsA,
        statsB: finalStatsB,
        diffA,
        diffB,
        worktreePathA: pair.a.path,
        worktreePathB: pair.b.path,
      });
      setCombineHandle(handle);
      setPhase("combining");
    } catch (err) {
      log.error(`Failed to launch combine: ${err}`);
    }
  }

  function interruptCombine() {
    log.info("User interrupted combine session (Ctrl+C)");
    try {
      combineHandle?.query.interrupt();
    } catch (err) {
      log.warn(`Failed to interrupt combine: ${err}`);
    }
  }

  function handleCombineComplete(result: CombineResult) {
    log.info(`Combine complete — error=${result.error}`);
    setPhase("adopting");
    setAdoptionStatus("Cleaning up...");

    if (!finalStatsA || !finalStatsB || !diffA || !diffB) {
      finishWithError("Missing comparison state for combine summary");
      return;
    }

    // Combine session applied changes directly to projectDir — no merge needed
    const summary = buildSummary({
      winner: "combine",
      statsA: finalStatsA,
      statsB: finalStatsB,
      diffA,
      diffB,
      merge: { success: true, method: "none", conflictFiles: [] },
      promptA: prompts.a,
      promptB: prompts.b,
      judgeResult,
      combineStats: result.stats,
    });

    cleanupWorktrees(marker.project_dir, worktreesRef.current!);
    worktreesRef.current = null;

    // No stash cleanup needed — stash was already popped in startExecution.

    log.info(`Combine adoption complete — summary length: ${summary.length}`);
    setExited(true);
    onResult({ type: "exit", summary });
    exit();
  }

  const handleExecutionComplete = useCallback(
    async (statsA: SessionStats, statsB: SessionStats) => {
      log.info("Execution complete — collecting diffs for comparison");
      setFinalStatsA(statsA);
      setFinalStatsB(statsB);

      const pair = worktreesRef.current;
      if (pair) {
        try {
          const [dA, dB] = await Promise.all([
            collectDiff(marker.project_dir, pair.a.branch, pair.a.path, seedShaRef.current),
            collectDiff(marker.project_dir, pair.b.branch, pair.b.path, seedShaRef.current),
          ]);
          setDiffA(dA);
          setDiffB(dB);
        } catch (err) {
          log.error(`Failed to collect diffs: ${err}`);
          // Set empty diffs so the user can still see stats and make a choice
          const emptyDiff: DiffStats = {
            filesChanged: 0,
            insertions: 0,
            deletions: 0,
            diffStat: "",
            changedFiles: [],
            untrackedFiles: [],
            dirtyFiles: [],
          };
          setDiffA(emptyDiff);
          setDiffB(emptyDiff);
        }
      }

      setPhase("comparing");
    },
    [marker.project_dir],
  );

  function adoptWinner(winner: "A" | "B") {
    log.info(`Adopting winner: ${winner}`);
    setPhase("adopting");
    setAdoptionStatus("Merging...");

    const pair = worktreesRef.current;
    if (!pair || !finalStatsA || !finalStatsB || !diffA || !diffB) {
      setAdoptionStatus("Error: missing state");
      finishWithError("Missing comparison state");
      return;
    }

    const winnerBranch = winner === "A" ? pair.a.branch : pair.b.branch;
    const winnerPath = winner === "A" ? pair.a.path : pair.b.path;
    const winnerDiff = winner === "A" ? diffA : diffB;

    // Commit any uncommitted changes in the worktree so git merge picks them up.
    // Without this, dirty files (edited but not committed by the session) are lost.
    commitWorktreeChanges(winnerPath);

    // Stash current dirty state so main is clean for the merge.
    // After merge + soft-reset, we pop the stash to restore dirty state
    // alongside the winner's changes.
    const preAdoptStash = stashDirtyState(marker.project_dir);
    const headBefore = getHead(marker.project_dir);
    const merge = mergeWinner(marker.project_dir, winnerBranch, winner);

    if (merge.success) {
      softResetTo(marker.project_dir, headBefore);
    }

    // Restore dirty state alongside the winner's staged changes.
    if (preAdoptStash.stashed) {
      stashPop(marker.project_dir);
    }

    // Copy untracked files from winner worktree before cleanup destroys them
    // (safety net — commitWorktreeChanges should have staged+committed these too)
    if (winnerDiff.untrackedFiles.length > 0) {
      setAdoptionStatus("Copying untracked files...");
      copyUntrackedFiles(winnerPath, marker.project_dir, winnerDiff.untrackedFiles);
    }

    setAdoptionStatus(
      merge.success ? "Applied as uncommitted changes" : "Merge failed — conflicts",
    );

    const summary = buildSummary({
      winner,
      statsA: finalStatsA,
      statsB: finalStatsB,
      diffA,
      diffB,
      merge,
      promptA: prompts.a,
      promptB: prompts.b,
      judgeResult,
    });

    cleanupWorktrees(marker.project_dir, pair);
    worktreesRef.current = null;

    log.info(`Adoption complete — summary length: ${summary.length}`);
    setExited(true);
    onResult({ type: "exit", summary });
    exit();
  }

  function cleanup() {
    deregisterCleanupRef.current?.();
    deregisterCleanupRef.current = null;

    if (worktreesRef.current) {
      cleanupWorktrees(marker.project_dir, worktreesRef.current);
      worktreesRef.current = null;
    }
    if (hadStashRef.current && !stashPoppedRef.current) {
      stashPop(marker.project_dir);
      stashPoppedRef.current = true;
    }
  }

  function finishWithError(msg: string) {
    cleanup();
    setExited(true);
    onResult({ type: "exit", summary: `Error: ${msg}` });
    exit();
  }

  return (
    <Box flexDirection="column" width="100%" height="100%">
      {/* Compact header — single line */}
      <Box>
        <Text bold color="cyan">
          exmode
        </Text>
        <Text dimColor> {marker.current_branch} </Text>
        <Text dimColor>({marker.parent_session_id.slice(0, 8)})</Text>
      </Box>

      {/* Phase content — takes all remaining space.
         Use display="none" instead of conditional rendering so that
         components (especially Execution with its stream consumers)
         stay mounted when the diagnostic overlay is shown. */}
      <Box flexDirection="column" flexGrow={1}>
        {showDiagnostic && <Diagnostic marker={marker} onClose={() => setShowDiagnostic(false)} />}

        <Box display={showDiagnostic ? "none" : "flex"} flexDirection="column" flexGrow={1}>
          {phase === "review" && <PromptReview prompts={prompts} />}

          {phase === "executing" && handleA && handleB && (
            <Execution handleA={handleA} handleB={handleB} onComplete={handleExecutionComplete} />
          )}

          {phase === "comparing" && finalStatsA && finalStatsB && diffA && diffB && (
            <Comparison
              statsA={finalStatsA}
              statsB={finalStatsB}
              diffA={diffA}
              diffB={diffB}
              judgeResult={judgeResult}
            />
          )}

          {phase === "judging" && judgeHandle && (
            <JudgeView handle={judgeHandle} onComplete={handleJudgeComplete} />
          )}

          {phase === "combining" && combineHandle && (
            <CombineView handle={combineHandle} onComplete={handleCombineComplete} />
          )}

          {phase === "adopting" && (
            <Box>
              <Text>{adoptionStatus}</Text>
            </Box>
          )}
        </Box>
      </Box>

      {/* Bottom bar — shortcuts (hidden when diagnostic is open, it has its own) */}
      {!showDiagnostic && <KeyHint phase={phase} />}
    </Box>
  );
}

// --- Exports ---

export async function runApp(marker: MarkerFile): Promise<string> {
  let prompts = { ...marker.prompts };

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let appResult: AppResult | null = null;

    const ink = withFullScreen(
      <App marker={marker} initialPrompts={prompts} onResult={(r) => (appResult = r)} />,
    );
    await ink.start();
    await ink.waitUntilExit();

    const result = appResult as AppResult | null;

    if (!result || result.type === "exit") {
      return result?.summary ?? "";
    }

    const which = result.which;
    prompts = { ...result.prompts };
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(EXMODE_DIR, { recursive: true });
    const tmpPath = join(EXMODE_DIR, `prompt-${which}.md`);
    writeFileSync(tmpPath, prompts[which], "utf-8");

    log.info(`Opening zen editor for prompt ${which.toUpperCase()}`);
    const zenInk = withFullScreen(
      <ZenEditorApp filePath={tmpPath} title={`Editing Prompt ${which.toUpperCase()}`} />,
    );
    await zenInk.start();
    await zenInk.waitUntilExit();

    try {
      const edited = readFileSync(tmpPath, "utf-8");
      prompts[which] = edited;
      log.info(`Prompt ${which.toUpperCase()} edited — ${edited.length} chars`);
    } catch {
      log.warn(`Failed to read back edited prompt ${which}`);
    }
  }
}

export async function runEditor(filePath: string): Promise<void> {
  const resolvedPath = resolve(filePath);
  const sizeBefore = statSync(resolvedPath, { throwIfNoEntry: false })?.size ?? -1;
  log.info(`runEditor: opening ${resolvedPath} (${sizeBefore} bytes)`);

  const ink = withFullScreen(<ZenEditorApp filePath={resolvedPath} title="Editing prompt" />);
  await ink.start();
  await ink.waitUntilExit();

  const sizeAfter = statSync(resolvedPath, { throwIfNoEntry: false })?.size ?? -1;
  log.info(`runEditor: closed — file is now ${sizeAfter} bytes (was ${sizeBefore})`);
  if (sizeBefore === sizeAfter) {
    log.warn("runEditor: file size unchanged — user may not have saved");
  }
}
