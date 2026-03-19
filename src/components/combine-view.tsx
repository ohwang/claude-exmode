import React, { useState, useEffect } from "react";
import { Box, Text, useStdout, useInput } from "ink";
import type { CombineHandle } from "../agent/combine-session.js";
import {
  useStreamConsumer,
  styleColor,
  type StreamStats,
} from "../hooks/use-stream-consumer.js";
import { TopBorder } from "./split-pane.js";
import { truncateAnsi } from "../util/ansi.js";

export interface CombineResult {
  stats: StreamStats;
  done: boolean;
  error: string | null;
}

interface CombineViewProps {
  handle: CombineHandle;
  onComplete: (result: CombineResult) => void;
}

export function CombineView({ handle, onComplete }: CombineViewProps) {
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const rows = stdout?.rows ?? 40;
  const viewportHeight = Math.max(rows - 2, 10);
  const contentWidth = width - 4;

  const [pendingResult, setPendingResult] = useState<CombineResult | null>(null);

  const { visible, partial, stats, scrollInfo } = useStreamConsumer({
    query: handle.query,
    label: "combine",
    visibleLines: viewportHeight,
    focused: true,
    contentWidth,
  });

  useEffect(() => {
    if (!stats.done) return;
    setPendingResult({
      stats,
      done: true,
      error: stats.error,
    });
  }, [stats.done, stats.error]);

  useInput((input, key) => {
    if (pendingResult && key.return) {
      onComplete(pendingResult);
    }
  });

  const status = !stats.done
    ? "Combining approaches..."
    : stats.error
      ? "Errored — press Enter to continue"
      : "Done — press Enter to continue";

  const titleText = `Combine A + B — ${status}${scrollInfo}`;

  return (
    <Box flexDirection="column" flexGrow={1}>
      <TopBorder title={titleText} width={width} color="yellow" />
      <Box
        flexDirection="column"
        borderStyle="round"
        borderTop={false}
        borderColor="yellow"
        height={viewportHeight + 1}
        overflow="hidden"
        flexGrow={1}
      >
        {visible.map((line, i) => (
          <Text key={i} color={styleColor(line.style)} dimColor={line.style === "tool"}>
            {truncateAnsi(line.text, contentWidth)}
          </Text>
        ))}
        {partial && !stats.done && (
          <Text dimColor wrap="truncate">{partial}</Text>
        )}
      </Box>
    </Box>
  );
}
