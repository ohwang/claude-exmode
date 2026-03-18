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
import type { SessionStats } from "./components/session-stream.js";
import { writeFileSync, readFileSync } from "node:fs";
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

// --- Exmode App (marker file exists) ---

interface AppProps {
  marker: MarkerFile;
  onExit: (summary: string) => void;
}

function App({ marker, onExit }: AppProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const height = stdout?.rows ?? 40;

  const [phase, setPhase] = useState<Phase>("review");
  const [prompts, setPrompts] = useState(marker.prompts);
  const [exited, setExited] = useState(false);
  const [editing, setEditing] = useState<"a" | "b" | null>(null);

  // Execution state
  const [handleA, setHandleA] = useState<SessionHandle | null>(null);
  const [handleB, setHandleB] = useState<SessionHandle | null>(null);
  const worktreesRef = useRef<WorktreePair | null>(null);
  const hadTempCommitRef = useRef(false);

  // Comparison state
  const [finalStatsA, setFinalStatsA] = useState<SessionStats | null>(null);
  const [finalStatsB, setFinalStatsB] = useState<SessionStats | null>(null);
  const [diffA, setDiffA] = useState<DiffStats | null>(null);
  const [diffB, setDiffB] = useState<DiffStats | null>(null);

  // Adoption state
  const [adoptionStatus, setAdoptionStatus] = useState<string>("");

  useInput((input, key) => {
    if (exited || editing) return;

    if (phase === "review") {
      if (key.return) {
        startExecution();
      } else if (key.escape) {
        setExited(true);
        onExit("");
        exit();
      } else if (input === "e") {
        openPromptEditor("a");
      } else if (input === "E") {
        openPromptEditor("b");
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
      } else if (key.escape) {
        cleanup();
        setExited(true);
        onExit("");
        exit();
      }
    }
  });

  function openPromptEditor(which: "a" | "b") {
    // Write current prompt to a temp file for neovim to edit
    const tmpPath = join(EXMODE_DIR, `prompt-${which}.md`);
    writeFileSync(tmpPath, prompts[which], "utf-8");
    setEditing(which);
  }

  function handleEditorExit() {
    if (!editing) return;
    // Read back the edited prompt
    const tmpPath = join(EXMODE_DIR, `prompt-${editing}.md`);
    try {
      const edited = readFileSync(tmpPath, "utf-8");
      setPrompts((prev) => ({ ...prev, [editing]: edited }));
      log.info(`Prompt ${editing.toUpperCase()} edited — ${edited.length} chars`);
    } catch {
      log.warn(`Failed to read back edited prompt ${editing}`);
    }
    setEditing(null);
  }

  function startExecution() {
    try {
      hadTempCommitRef.current = createTempCommit(marker.project_dir);

      const pair = createWorktrees(
        marker.project_dir,
        marker.parent_session_id,
      );
      worktreesRef.current = pair;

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
      if (worktreesRef.current) {
        cleanupWorktrees(marker.project_dir, worktreesRef.current);
      }
      if (hadTempCommitRef.current) {
        resetTempCommit(marker.project_dir);
      }
      setExited(true);
      onExit(`Error starting execution: ${err}`);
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
    // Sessions will emit result messages with is_error/subtype indicating interruption,
    // which SessionStream handles — it calls onDone/onStats, triggering handleExecutionComplete.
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
    });

    cleanupWorktrees(marker.project_dir, pair);
    worktreesRef.current = null;

    if (hadTempCommitRef.current) {
      resetTempCommit(marker.project_dir);
      hadTempCommitRef.current = false;
    }

    log.info(`Adoption complete — summary length: ${summary.length}`);
    setExited(true);
    onExit(summary);
    exit();
  }

  function cleanup() {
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
    onExit(`Error: ${msg}`);
    exit();
  }

  // When editing a prompt, show fullscreen neovim
  if (editing) {
    const tmpPath = join(EXMODE_DIR, `prompt-${editing}.md`);
    return (
      <Box flexDirection="column" width={width} height={height}>
        <Box height={1}>
          <Text bold color="cyan">
            Editing Approach {editing.toUpperCase()} prompt
          </Text>
          <Text dimColor> — :wq to save, :q! to cancel</Text>
        </Box>
        <NeovimEditor
          width={width}
          height={height - 1}
          config={{
            file: tmpPath,
            showChrome: false,
            nvimArgs: ["--clean"],
            onExit: handleEditorExit,
          }}
        />
      </Box>
    );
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

export async function runApp(marker: MarkerFile): Promise<string> {
  let summary = "";

  const ink = withFullScreen(
    <App marker={marker} onExit={(s) => (summary = s)} />,
  );
  await ink.start();
  await ink.waitUntilExit();
  return summary;
}

export async function runEditor(filePath: string): Promise<void> {
  const ink = withFullScreen(<EditorApp filePath={filePath} />);
  await ink.start();
  await ink.waitUntilExit();
}
