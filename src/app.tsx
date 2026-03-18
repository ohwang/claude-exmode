import React, { useState, useCallback, useRef } from "react";
import { Box, Text, useApp, useInput, useStdout } from "ink";
import { withFullScreen } from "fullscreen-ink";
import { NeovimEditor } from "neovim-ink";
import type { MarkerFile } from "./marker/protocol.js";
import type { Phase } from "./components/key-hint.js";
import { PromptReview } from "./components/prompt-review.js";
import { Execution } from "./components/execution.js";
import { Comparison } from "./components/comparison.js";
import { KeyHint } from "./components/key-hint.js";
import { log } from "./util/logger.js";
import { createTempCommit, resetTempCommit } from "./git/temp-commit.js";
import {
  createWorktrees,
  cleanupWorktrees,
  type WorktreePair,
} from "./git/worktree.js";
import { collectDiff, type DiffStats } from "./git/diff.js";
import { mergeWinner } from "./git/merge.js";
import { buildSummary } from "./summary/builder.js";
import {
  launchForkedSession,
  type SessionHandle,
} from "./agent/fork-session.js";
import { launchJudgeSession, type JudgeHandle } from "./agent/judge-session.js";
import { JudgeView, type JudgeResult } from "./components/judge-view.js";
import type { SessionStats } from "./components/session-stream.js";
import { registerCleanup } from "./util/signal-cleanup.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const EXMODE_DIR = join(homedir(), ".claude-exmode");

// --- Editor-only mode (no marker file) ---

function EditorApp({
  filePath,
}: {
  filePath: string;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const height = stdout?.rows ?? 40;

  return (
    <Box flexDirection="column" width={width} height={height}>
      <NeovimEditor
        width={width}
        height={height}
        config={{
          file: filePath,
          showChrome: false,
          nvimArgs: ["--clean"],
          onExit: () => exit(),
        }}
      />
    </Box>
  );
}

// --- Zen editor for prompt editing (separate fullscreen instance) ---

function ZenEditorApp({
  filePath,
  title,
}: {
  filePath: string;
  title: string;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const height = stdout?.rows ?? 40;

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
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const height = stdout?.rows ?? 40;

  const [phase, setPhase] = useState<Phase>("review");
  const [prompts, setPrompts] = useState(initialPrompts);
  const [exited, setExited] = useState(false);

  // Execution state
  const [handleA, setHandleA] = useState<SessionHandle | null>(null);
  const [handleB, setHandleB] = useState<SessionHandle | null>(null);
  const worktreesRef = useRef<WorktreePair | null>(null);
  const hadTempCommitRef = useRef(false);
  const deregisterCleanupRef = useRef<(() => void) | null>(null);

  // Comparison state
  const [finalStatsA, setFinalStatsA] = useState<SessionStats | null>(null);
  const [finalStatsB, setFinalStatsB] = useState<SessionStats | null>(null);
  const [diffA, setDiffA] = useState<DiffStats | null>(null);
  const [diffB, setDiffB] = useState<DiffStats | null>(null);

  // Judge state
  const [judgeHandle, setJudgeHandle] = useState<JudgeHandle | null>(null);
  const [judgeResult, setJudgeResult] = useState<JudgeResult | null>(null);

  // Adoption state
  const [adoptionStatus, setAdoptionStatus] = useState<string>("");

  useInput((input, key) => {
    if (exited) return;

    if (phase === "review") {
      if (key.return) {
        startExecution();
      } else if (key.escape) {
        setExited(true);
        onResult({ type: "exit", summary: "" });
        exit();
      } else if (input === "e") {
        // Signal to orchestrator: exit app, run zen editor for prompt A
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
    }
  });

  function startExecution() {
    try {
      hadTempCommitRef.current = createTempCommit(marker.project_dir);

      const pair = createWorktrees(
        marker.project_dir,
        marker.parent_session_id,
      );
      worktreesRef.current = pair;

      // Register cleanup for signal handlers (SIGINT/SIGTERM)
      deregisterCleanupRef.current = registerCleanup(() => {
        if (worktreesRef.current) {
          cleanupWorktrees(marker.project_dir, worktreesRef.current);
          worktreesRef.current = null;
        }
        if (hadTempCommitRef.current) {
          resetTempCommit(marker.project_dir);
          hadTempCommitRef.current = false;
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
      if (hadTempCommitRef.current) {
        resetTempCommit(marker.project_dir);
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

  const handleExecutionComplete = useCallback(
    (statsA: SessionStats, statsB: SessionStats) => {
      log.info("Execution complete — collecting diffs for comparison");
      setFinalStatsA(statsA);
      setFinalStatsB(statsB);

      const pair = worktreesRef.current;
      if (pair) {
        const dA = collectDiff(marker.project_dir, pair.a.branch);
        const dB = collectDiff(marker.project_dir, pair.b.branch);
        setDiffA(dA);
        setDiffB(dB);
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

    const merge = mergeWinner(marker.project_dir, winnerBranch, winner);
    setAdoptionStatus(merge.success ? `Merged via ${merge.method}` : "Merge failed — conflicts");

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

    if (hadTempCommitRef.current) {
      resetTempCommit(marker.project_dir);
      hadTempCommitRef.current = false;
    }

    log.info(`Adoption complete — summary length: ${summary.length}`);
    setExited(true);
    onResult({ type: "exit", summary });
    exit();
  }

  function cleanup() {
    // Deregister signal cleanup since we're handling it here
    deregisterCleanupRef.current?.();
    deregisterCleanupRef.current = null;

    if (worktreesRef.current) {
      cleanupWorktrees(marker.project_dir, worktreesRef.current);
      worktreesRef.current = null;
    }
    if (hadTempCommitRef.current) {
      resetTempCommit(marker.project_dir);
      hadTempCommitRef.current = false;
    }
  }

  function finishWithError(msg: string) {
    cleanup();
    setExited(true);
    onResult({ type: "exit", summary: `Error: ${msg}` });
    exit();
  }

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">
          claude-exmode
        </Text>
        <Text> — Fork and Compare</Text>
      </Box>

      <Box marginBottom={1} flexDirection="column">
        <Text>
          <Text bold>Session:</Text> {marker.parent_session_id}
        </Text>
        <Text>
          <Text bold>Branch:</Text> {marker.current_branch}
        </Text>
      </Box>

      {phase === "review" && <PromptReview prompts={prompts} />}

      {phase === "executing" && handleA && handleB && (
        <Execution
          handleA={handleA}
          handleB={handleB}
          onComplete={handleExecutionComplete}
        />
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
        <JudgeView
          handle={judgeHandle}
          onComplete={handleJudgeComplete}
        />
      )}

      {phase === "adopting" && (
        <Box>
          <Text>{adoptionStatus}</Text>
        </Box>
      )}

      <KeyHint phase={phase} />
    </Box>
  );
}

// --- Exports ---

/**
 * Run the exmode app with an edit loop:
 * App signals "edit prompt" → orchestrator exits app, runs zen editor,
 * reads back the edited prompt, re-launches app with updated prompts.
 */
export async function runApp(marker: MarkerFile): Promise<string> {
  let prompts = { ...marker.prompts };

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let appResult: AppResult | null = null;

    const ink = withFullScreen(
      <App
        marker={marker}
        initialPrompts={prompts}
        onResult={(r) => (appResult = r)}
      />,
    );
    await ink.start();
    await ink.waitUntilExit();

    // TypeScript can't see that appResult is set inside the closure after await,
    // so we cast to the runtime type.
    const result = appResult as AppResult | null;

    if (!result || result.type === "exit") {
      return result?.summary ?? "";
    }

    // result.type === "edit" — run zen editor for the prompt
    const which = result.which;
    prompts = { ...result.prompts };
    const tmpPath = join(EXMODE_DIR, `prompt-${which}.md`);

    // Write current prompt to temp file
    const { writeFileSync } = await import("node:fs");
    writeFileSync(tmpPath, prompts[which], "utf-8");

    log.info(`Opening zen editor for prompt ${which.toUpperCase()}`);
    const zenInk = withFullScreen(
      <ZenEditorApp
        filePath={tmpPath}
        title={`Editing Approach ${which.toUpperCase()} prompt`}
      />,
    );
    await zenInk.start();
    await zenInk.waitUntilExit();

    // Read back the edited prompt
    try {
      const edited = readFileSync(tmpPath, "utf-8");
      prompts[which] = edited;
      log.info(`Prompt ${which.toUpperCase()} edited — ${edited.length} chars`);
    } catch {
      log.warn(`Failed to read back edited prompt ${which}`);
    }

    // Loop back — re-launch the App with updated prompts
  }
}

export async function runEditor(filePath: string): Promise<void> {
  const ink = withFullScreen(
    <ZenEditorApp filePath={filePath} title="Editing prompt" />,
  );
  await ink.start();
  await ink.waitUntilExit();
}
