import React, { useState, useEffect } from "react";
import { Box, Text } from "ink";
import type { SessionHandle } from "../agent/fork-session.js";
import {
  useStreamConsumer,
  styleColor,
  type StreamStats,
} from "../hooks/use-stream-consumer.js";
import { formatDuration } from "../util/format.js";
import { truncateAnsi } from "../util/ansi.js";
import { useTerminalSize } from "../hooks/use-terminal-size.js";

/** Re-export StreamStats as SessionStats for backward compatibility. */
export type SessionStats = StreamStats;

interface SessionStreamProps {
  handle: SessionHandle;
  onStats: (stats: SessionStats) => void;
  onDone: () => void;
  /** When true and session is done, enables scroll via j/k/d/u/g/G keys. */
  focused?: boolean;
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
  const { width: termWidth } = useTerminalSize();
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
        <Text dimColor>{truncateAnsi(partial, contentWidth)}</Text>
      )}
      {!stats.done && (
        <Text dimColor>
          {spinnerFrame} turn {stats.turns || 1}{stats.lastTool ? ` · ${toolLabel(stats.lastTool)}` : ""} | {formatDuration(stats.durationMs)}
        </Text>
      )}
      {stats.done && !stats.error && (
        <Text>
          <Text color="green">✓ {stats.turns} turns | ${stats.cost.toFixed(2)} | {formatDuration(stats.durationMs)}</Text>
          {scrollInfo ? <Text dimColor>{scrollInfo}</Text> : null}
        </Text>
      )}
      {stats.done && stats.error && (
        <Text color="red">✗ Error: {stats.error}</Text>
      )}
    </Box>
  );
}
