import { useApp, useInput } from "ink";
import { useCallback, useEffect, useRef, useState } from "react";
import { type CombineHandle, launchCombineSession } from "../agent/combine-session.js";
import { launchForkedSession, type SessionHandle } from "../agent/fork-session.js";
import { type JudgeHandle, launchJudgeSession } from "../agent/judge-session.js";
import type { CombineResult } from "../components/combine-view.js";
import type { JudgeResult } from "../components/judge-view.js";
import type { Phase } from "../components/key-hint.js";
import type { SessionStats } from "../components/session-stream.js";
import { commitWorktreeChanges } from "../git/commit-worktree.js";
import { copyUntrackedFiles } from "../git/copy-untracked.js";
import { collectDiff, type DiffStats } from "../git/diff.js";
import { getHead, mergeWinner, softResetTo } from "../git/merge.js";
import { seedWorktreeFromStash, stashDirtyState, stashPop } from "../git/stash.js";
import { cleanupWorktrees, createWorktrees, type WorktreePair } from "../git/worktree.js";
import type { MarkerFile } from "../marker/protocol.js";
import { buildSummary } from "../summary/builder.js";
import { log } from "../util/logger.js";
import { registerCleanup } from "../util/signal-cleanup.js";

/** Serializable snapshot of comparison state — used to preserve state across zen editor round-trips. */
export interface ComparisonSnapshot {
  prompts: { a: string; b: string };
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  worktreePaths: { a: string; b: string };
  worktreeBranches: { a: string; b: string };
  judgeResult: JudgeResult | null;
}

/** Result from the orchestrator — either a final summary, or a request to edit. */
export type AppResult =
  | { type: "exit"; summary: string }
  | { type: "edit"; which: "a" | "b"; prompts: { a: string; b: string } }
  | {
      type: "edit-judge";
      criteria: string;
      selectedIndex: number;
      snapshot: ComparisonSnapshot;
    };

interface UseOrchestratorOptions {
  marker: MarkerFile;
  initialPrompts: { a: string; b: string };
  onResult: (result: AppResult) => void;
  /** Restored snapshot when returning from judge criteria editing. */
  restoredSnapshot?: ComparisonSnapshot;
  /** Pre-loaded judge criteria text (after zen editor edit). */
  initialJudgeCriteria?: string;
  /** Which template was selected before editing. */
  initialJudgeSetupIndex?: number;
}

export interface AdoptionError {
  message: string;
  winner: "A" | "B";
  worktreePathA: string;
  worktreePathB: string;
}

export interface OrchestratorState {
  phase: Phase;
  prompts: { a: string; b: string };
  handleA: SessionHandle | null;
  handleB: SessionHandle | null;
  finalStatsA: SessionStats | null;
  finalStatsB: SessionStats | null;
  diffA: DiffStats | null;
  diffB: DiffStats | null;
  judgeHandle: JudgeHandle | null;
  judgeResult: JudgeResult | null;
  combineHandle: CombineHandle | null;
  adoptionStatus: string;
  adoptionError: AdoptionError | null;
  showDiagnostic: boolean;
  setShowDiagnostic: (show: boolean) => void;
  handleExecutionComplete: (statsA: SessionStats, statsB: SessionStats) => Promise<void>;
  handleJudgeComplete: (result: JudgeResult) => void;
  handleCombineComplete: (result: CombineResult) => void;
  // Judge setup
  judgeCriteria: string | null;
  judgeSetupIndex: number;
  handleJudgeLaunch: (criteria: string) => void;
  handleJudgeEdit: (criteria: string, selectedIndex: number) => void;
  handleJudgeSetupCancel: () => void;
}

export function useOrchestrator(opts: UseOrchestratorOptions): OrchestratorState {
  const {
    marker,
    initialPrompts,
    onResult,
    restoredSnapshot,
    initialJudgeCriteria,
    initialJudgeSetupIndex,
  } = opts;
  const { exit } = useApp();

  // If we have a restored snapshot, start in judge-setup phase
  const hasSnapshot = !!restoredSnapshot;
  const [phase, setPhase] = useState<Phase>(hasSnapshot ? "judge-setup" : "review");
  const [prompts] = useState(initialPrompts);
  const [exited, setExited] = useState(false);

  // Execution state
  const [handleA, setHandleA] = useState<SessionHandle | null>(null);
  const [handleB, setHandleB] = useState<SessionHandle | null>(null);
  const worktreesRef = useRef<WorktreePair | null>(
    restoredSnapshot
      ? {
          a: {
            path: restoredSnapshot.worktreePaths.a,
            branch: restoredSnapshot.worktreeBranches.a,
          },
          b: {
            path: restoredSnapshot.worktreePaths.b,
            branch: restoredSnapshot.worktreeBranches.b,
          },
        }
      : null,
  );
  const hadStashRef = useRef(false);
  // When restoring from snapshot, stash was already popped in the original execution
  const stashPoppedRef = useRef(hasSnapshot);
  const cleanHeadShaRef = useRef("");
  const seedShaRef = useRef<string | undefined>(undefined);
  const deregisterCleanupRef = useRef<(() => void) | null>(null);

  // Comparison state — restore from snapshot if available
  const [finalStatsA, setFinalStatsA] = useState<SessionStats | null>(
    restoredSnapshot?.statsA ?? null,
  );
  const [finalStatsB, setFinalStatsB] = useState<SessionStats | null>(
    restoredSnapshot?.statsB ?? null,
  );
  const [diffA, setDiffA] = useState<DiffStats | null>(restoredSnapshot?.diffA ?? null);
  const [diffB, setDiffB] = useState<DiffStats | null>(restoredSnapshot?.diffB ?? null);

  // Judge state
  const [judgeHandle, setJudgeHandle] = useState<JudgeHandle | null>(null);
  const [judgeResult, setJudgeResult] = useState<JudgeResult | null>(
    restoredSnapshot?.judgeResult ?? null,
  );

  // Judge setup state
  const [judgeCriteria, setJudgeCriteria] = useState<string | null>(initialJudgeCriteria ?? null);
  const [judgeSetupIndex, setJudgeSetupIndex] = useState(initialJudgeSetupIndex ?? 0);

  // Combine state
  const [combineHandle, setCombineHandle] = useState<CombineHandle | null>(null);

  // Adoption state
  const [adoptionStatus, setAdoptionStatus] = useState<string>("");
  const [adoptionError, setAdoptionError] = useState<AdoptionError | null>(null);

  // Diagnostic overlay
  const [showDiagnostic, setShowDiagnostic] = useState(false);

  // Register cleanup for restored worktrees (from snapshot round-trip)
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only effect — snapshot state is fixed at init
  useEffect(() => {
    if (hasSnapshot && worktreesRef.current && !deregisterCleanupRef.current) {
      deregisterCleanupRef.current = registerCleanup(() => {
        if (worktreesRef.current) {
          cleanupWorktrees(marker.project_dir, worktreesRef.current);
          worktreesRef.current = null;
        }
      });
    }
  }, []);

  // --- Input handling ---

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
        // Go to judge-setup instead of launching directly
        setPhase("judge-setup");
      } else if (input === "C") {
        startCombine();
      } else if (key.escape) {
        cleanup();
        setExited(true);
        onResult({ type: "exit", summary: "" });
        exit();
      }
    } else if (phase === "judge-setup") {
      // Input is handled by JudgeSetup component — skip orchestrator handling
    } else if (phase === "judging") {
      if (input === "c" && key.ctrl) {
        interruptJudge();
      }
    } else if (phase === "combining") {
      if (input === "c" && key.ctrl) {
        interruptCombine();
      }
    } else if (phase === "adopt-error") {
      if (input === "r" && adoptionError) {
        // Retry — clear error and re-attempt adoption
        setAdoptionError(null);
        adoptWinner(adoptionError.winner);
      } else if (input === "k") {
        // Keep worktrees intact, exit with paths so user can manually recover
        const pair = worktreesRef.current;
        const paths = pair ? `\nWorktree A: ${pair.a.path}\nWorktree B: ${pair.b.path}` : "";
        deregisterCleanupRef.current?.();
        deregisterCleanupRef.current = null;
        worktreesRef.current = null;
        setExited(true);
        onResult({
          type: "exit",
          summary: `Adoption failed — worktrees preserved for manual recovery.${paths}`,
        });
        exit();
      } else if (input === "q") {
        // Cleanup and exit
        finishWithError(adoptionError?.message ?? "Adoption failed");
      }
    }
  });

  // --- Orchestration actions ---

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

  function startJudgeWithCriteria(criteria: string) {
    const pair = worktreesRef.current;
    if (!pair || !finalStatsA || !finalStatsB || !diffA || !diffB) {
      log.warn("startJudge: missing state — cannot launch judge");
      return;
    }

    log.info(`Launching AI judge session with criteria (${criteria.length} chars)`);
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
        criteria,
      });
      setJudgeHandle(handle);
      setPhase("judging");
    } catch (err) {
      log.error(`Failed to launch judge: ${err}`);
    }
  }

  // --- Judge setup handlers ---

  function handleJudgeLaunch(criteria: string) {
    setJudgeCriteria(criteria);
    startJudgeWithCriteria(criteria);
  }

  function handleJudgeEdit(criteria: string, selectedIndex: number) {
    const pair = worktreesRef.current;
    if (!pair || !finalStatsA || !finalStatsB || !diffA || !diffB) {
      log.warn("handleJudgeEdit: missing state — cannot edit");
      return;
    }

    setJudgeSetupIndex(selectedIndex);

    // Build snapshot so state can be restored after zen editor round-trip
    const snapshot: ComparisonSnapshot = {
      prompts,
      statsA: finalStatsA,
      statsB: finalStatsB,
      diffA,
      diffB,
      worktreePaths: { a: pair.a.path, b: pair.b.path },
      worktreeBranches: { a: pair.a.branch, b: pair.b.branch },
      judgeResult,
    };

    // Deregister cleanup so worktrees survive the app restart
    deregisterCleanupRef.current?.();
    deregisterCleanupRef.current = null;

    setExited(true);
    onResult({
      type: "edit-judge",
      criteria,
      selectedIndex,
      snapshot,
    });
    exit();
  }

  function handleJudgeSetupCancel() {
    setPhase("comparing");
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

    try {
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
    } catch (err) {
      log.error(`adoptWinner failed: ${err}`);
      const pair = worktreesRef.current;
      setAdoptionError({
        message: String(err),
        winner,
        worktreePathA: pair?.a.path ?? "(unknown)",
        worktreePathB: pair?.b.path ?? "(unknown)",
      });
      setPhase("adopt-error");
    }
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

  return {
    phase,
    prompts,
    handleA,
    handleB,
    finalStatsA,
    finalStatsB,
    diffA,
    diffB,
    judgeHandle,
    judgeResult,
    combineHandle,
    adoptionStatus,
    adoptionError,
    showDiagnostic,
    setShowDiagnostic,
    handleExecutionComplete,
    handleJudgeComplete,
    handleCombineComplete,
    // Judge setup
    judgeCriteria,
    judgeSetupIndex,
    handleJudgeLaunch,
    handleJudgeEdit,
    handleJudgeSetupCancel,
  };
}
