import React, { useState, useEffect } from "react";
import { Box, Text, useStdout } from "ink";
import type { SessionHandle } from "../agent/fork-session.js";
import {
  useStreamConsumer,
  styleColor,
  formatDuration,
  type StreamStats,
} from "../hooks/use-stream-consumer.js";

/** Re-export StreamStats as SessionStats for backward compatibility. */
export type SessionStats = StreamStats;

interface SessionStreamProps {
  handle: SessionHandle;
  onStats: (stats: SessionStats) => void;
  onDone: () => void;
  /** When true and session is done, enables scroll via j/k/d/u/g/G keys. */
  focused?: boolean;
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

/** Strip ANSI escape codes to get visible character count. */
function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/**
 * Truncate a string to `maxVisible` visible characters, preserving ANSI escape
 * sequences and appending a reset + "…" if truncated.
 */
function truncateAnsi(s: string, maxVisible: number): string {
  let visible = 0;
  let i = 0;
  while (i < s.length && visible < maxVisible) {
    // Skip ANSI escape sequences (don't count as visible)
    if (s[i] === "\x1b" && s[i + 1] === "[") {
      const end = s.indexOf("m", i);
      if (end !== -1) { i = end + 1; continue; }
    }
    visible++;
    i++;
  }
  if (i >= s.length) return s; // no truncation needed
  return s.slice(0, i) + "\x1b[0m…";
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const TOOL_LABELS: Record<string, string> = {
  Read: "Reading file",
  Write: "Writing file",
  Edit: "Editing file",
  Bash: "Running command",
  Grep: "Searching code",
  Glob: "Finding files",
  Agent: "Running agent",
  WebSearch: "Searching web",
  WebFetch: "Fetching page",
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

export function SessionStream({ handle, onStats, onDone, focused = false }: SessionStreamProps) {
  const { stdout } = useStdout();
  const termWidth = stdout?.columns ?? 120;
  // Each pane is half the terminal minus gap; content is inside border (2 chars each side)
  const contentWidth = Math.floor((termWidth - 1) / 2) - 4;

  const { visible, partial, stats, scrollInfo } = useStreamConsumer({
    query: handle.query,
    label: handle.label,
    focused,
    contentWidth,
    onStats,
    onDone,
  });

  // Spinner tick — independent 100ms interval for smooth animation
  const [spinnerTick, setSpinnerTick] = useState(0);
  useEffect(() => {
    if (stats.done) return;
    const id = setInterval(() => setSpinnerTick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [stats.done]);
  const spinnerFrame = SPINNER[spinnerTick % SPINNER.length];

  return (
    <Box flexDirection="column" flexGrow={1}>
      {visible.map((line, i) => (
        <Text key={i} color={styleColor(line.style)} dimColor={line.style === "tool"}>
          {truncateAnsi(line.text, contentWidth)}
        </Text>
      ))}
      {partial && !stats.done && (
        <Text dimColor wrap="truncate">{partial}</Text>
      )}
      {!stats.done && (
        <Text dimColor>
          {spinnerFrame} turn {stats.turns || 1}{stats.lastTool ? ` · ${toolLabel(stats.lastTool)}` : ""} | {formatDuration(stats.durationMs)}
        </Text>
      )}
      {stats.done && !stats.error && (
        <Text color="green">
          ✓ {stats.turns} turns | ${stats.cost.toFixed(2)} | {formatDuration(stats.durationMs)}
          {scrollInfo && <Text dimColor>{scrollInfo}</Text>}
        </Text>
      )}
      {stats.done && stats.error && (
        <Text color="red">✗ Error: {stats.error}</Text>
      )}
    </Box>
  );
}
