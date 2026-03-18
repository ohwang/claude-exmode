import React, { useState, useCallback, useRef } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { withFullScreen } from "fullscreen-ink";
import type { MarkerFile } from "./marker/protocol.js";
import type { Phase } from "./components/key-hint.js";
import { PromptReview } from "./components/prompt-review.js";
import { Execution } from "./components/execution.js";
import { KeyHint } from "./components/key-hint.js";
import { editPrompts } from "./util/edit-prompts.js";
import { createTempCommit, resetTempCommit } from "./git/temp-commit.js";
import {
  createWorktrees,
  cleanupWorktrees,
  type WorktreePair,
} from "./git/worktree.js";
import {
  launchForkedSession,
  type SessionHandle,
} from "./agent/fork-session.js";
import type { SessionStats } from "./components/session-stream.js";

interface AppProps {
  marker: MarkerFile;
  onExit: (summary: string) => void;
}

function App({ marker, onExit }: AppProps) {
  const { exit } = useApp();
  const [phase, setPhase] = useState<Phase>("review");
  const [prompts, setPrompts] = useState(marker.prompts);
  const [exited, setExited] = useState(false);

  // Execution state
  const [handleA, setHandleA] = useState<SessionHandle | null>(null);
  const [handleB, setHandleB] = useState<SessionHandle | null>(null);
  const worktreesRef = useRef<WorktreePair | null>(null);
  const hadTempCommitRef = useRef(false);

  useInput((input, key) => {
    if (exited) return;

    if (phase === "review") {
      if (key.return) {
        startExecution();
      } else if (key.escape) {
        setExited(true);
        onExit("");
        exit();
      } else if (input === "e") {
        handleEditPrompts();
      }
    }
  });

  function startExecution() {
    try {
      // Create temp commit to capture dirty state
      hadTempCommitRef.current = createTempCommit(marker.project_dir);

      // Create worktrees
      const pair = createWorktrees(
        marker.project_dir,
        marker.parent_session_id,
      );
      worktreesRef.current = pair;

      // Launch forked sessions
      const a = launchForkedSession({
        prompt: prompts.a,
        parentSessionId: marker.parent_session_id,
        cwd: pair.a.path,
        label: "A",
      });
      const b = launchForkedSession({
        prompt: prompts.b,
        parentSessionId: marker.parent_session_id,
        cwd: pair.b.path,
        label: "B",
      });

      setHandleA(a);
      setHandleB(b);
      setPhase("executing");
    } catch (err) {
      // Clean up on failure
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

  const handleExecutionComplete = useCallback(
    (statsA: SessionStats, statsB: SessionStats) => {
      // For now, build a summary with stats and exit.
      // Phase 4 will add comparison UI and adoption.
      const pair = worktreesRef.current;

      // Clean up worktrees
      if (pair) {
        cleanupWorktrees(marker.project_dir, pair);
      }
      // Reset temp commit
      if (hadTempCommitRef.current) {
        resetTempCommit(marker.project_dir);
      }

      const summary = [
        "## Fork-and-Compare Result",
        "",
        "Both sessions completed. Comparison UI not yet implemented.",
        "",
        "### Session Stats",
        "| Metric | A | B |",
        "|--------|---|---|",
        `| Status | ${statsA.error ? "error" : "done"} | ${statsB.error ? "error" : "done"} |`,
        `| Turns | ${statsA.turns} | ${statsB.turns} |`,
        `| Cost | $${statsA.cost.toFixed(2)} | $${statsB.cost.toFixed(2)} |`,
        `| Duration | ${formatDuration(statsA.durationMs)} | ${formatDuration(statsB.durationMs)} |`,
      ].join("\n");

      setExited(true);
      onExit(summary);
      exit();
    },
    [marker.project_dir, onExit, exit],
  );

  function handleEditPrompts() {
    process.stdout.write("\x1b[?1049l");
    if (process.stdin.isTTY) process.stdin.setRawMode(false);

    const edited = editPrompts(prompts);

    process.stdout.write("\x1b[?1049h");
    process.stdout.write("\x1b[2J\x1b[H");
    if (process.stdin.isTTY) process.stdin.setRawMode(true);

    setPrompts(edited);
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
        <Text>
          <Text bold>Uncommitted:</Text>{" "}
          {marker.has_uncommitted ? "yes" : "no"}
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

      <KeyHint phase={phase} />
    </Box>
  );
}

function NoMarker({ onExit }: { onExit: () => void }) {
  const { exit } = useApp();

  useInput(() => {
    onExit();
    exit();
  });

  return (
    <Box flexDirection="column" padding={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">
          claude-exmode
        </Text>
        <Text> — Fork and Compare</Text>
      </Box>
      <Text>
        No marker file found. Run <Text bold>/exmode</Text> first to set up an
        experiment.
      </Text>
      <Box marginTop={1}>
        <Text dimColor>Press any key to exit.</Text>
      </Box>
    </Box>
  );
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

/**
 * Runs the fullscreen Ink TUI app and returns the summary string.
 */
export async function runApp(marker: MarkerFile): Promise<string> {
  let summary = "";

  const ink = withFullScreen(
    <App marker={marker} onExit={(s) => (summary = s)} />,
  );
  await ink.start();
  await ink.waitUntilExit();
  return summary;
}

/**
 * Shows a "no marker file" message and waits for any keypress to exit.
 */
export async function runNoMarker(): Promise<void> {
  const ink = withFullScreen(<NoMarker onExit={() => {}} />);
  await ink.start();
  await ink.waitUntilExit();
}
