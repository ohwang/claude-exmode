import React from "react";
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

export function SessionStream({ handle, onStats, onDone, focused = false }: SessionStreamProps) {
  const { stdout } = useStdout();
  const termWidth = stdout?.columns ?? 120;
  // Each pane is half the terminal minus gap; content is inside border (2 chars each side)
  const contentWidth = Math.floor((termWidth - 1) / 2) - 4;

  const { visible, partial, stats } = useStreamConsumer({
    query: handle.query,
    label: handle.label,
    focused,
    contentWidth,
    onStats,
    onDone,
  });

  return (
    <Box flexDirection="column" flexGrow={1}>
      {visible.map((line, i) => (
        <Text key={i} color={styleColor(line.style)} dimColor={line.style === "tool"}>
          {line.text}
        </Text>
      ))}
      {partial && !stats.done && (
        <Text dimColor>{partial}</Text>
      )}
      {!stats.done && (
        <Text dimColor>
          {stats.turns} turns | {formatDuration(stats.durationMs)}
        </Text>
      )}
      {stats.done && !stats.error && (
        <Text color="green">
          Done — {stats.turns} turns | ${stats.cost.toFixed(2)} |{" "}
          {formatDuration(stats.durationMs)}
        </Text>
      )}
      {stats.done && stats.error && (
        <Text color="red">Error: {stats.error}</Text>
      )}
    </Box>
  );
}
