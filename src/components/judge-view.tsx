import { Box, Text, useInput } from "ink";
import { useEffect, useState } from "react";
import type { JudgeHandle } from "../agent/judge-session.js";
import { styleColor, useStreamConsumer } from "../hooks/use-stream-consumer.js";
import { useTerminalSize } from "../hooks/use-terminal-size.js";
import { truncateAnsi } from "../util/ansi.js";
import { TopBorder } from "./split-pane.js";

export interface JudgeResult {
  recommendation: "A" | "B" | null;
  reasoning: string;
  done: boolean;
  error: string | null;
}

interface JudgeViewProps {
  handle: JudgeHandle;
  onComplete: (result: JudgeResult) => void;
}

export function JudgeView({ handle, onComplete }: JudgeViewProps) {
  const { width, height: rows } = useTerminalSize();
  // -2: top border (1) + bottom border (1), rendered outside the Box
  const viewportHeight = Math.max(rows - 2, 10);

  const [pendingResult, setPendingResult] = useState<JudgeResult | null>(null);

  const contentWidth = width - 4; // border chars
  const { visible, partial, stats, scrollInfo } = useStreamConsumer({
    query: handle.query,
    label: "judge",
    visibleLines: viewportHeight,
    focused: true, // always focused — full-screen single pane
    contentWidth,
  });

  // Extract recommendation once done
  useEffect(() => {
    if (!stats.done) return;
    const recommendation = extractRecommendation(stats.output);
    setPendingResult({
      recommendation,
      reasoning: stats.output,
      done: true,
      error: stats.error,
    });
  }, [stats.done, stats.output, stats.error]);

  // Enter to dismiss
  useInput((_input, key) => {
    if (pendingResult && key.return) {
      onComplete(pendingResult);
    }
  });

  const status = !stats.done
    ? "Analyzing..."
    : pendingResult?.recommendation
      ? `Recommends Prompt ${pendingResult.recommendation} — press Enter to continue`
      : pendingResult?.error
        ? `Error: ${pendingResult.error} — press Enter to continue`
        : "Analysis complete — press Enter to continue";

  const titleText = `AI Judge — ${status}${scrollInfo}`;

  return (
    <Box flexDirection="column" flexGrow={1}>
      <TopBorder title={titleText} width={width} color="magenta" />
      <Box
        flexDirection="column"
        borderStyle="round"
        borderTop={false}
        borderColor="magenta"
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
          <Text dimColor wrap="truncate">
            {partial}
          </Text>
        )}
      </Box>
    </Box>
  );
}

function extractRecommendation(output: string): "A" | "B" | null {
  const match = output.match(/RECOMMENDATION:\s*([AB])\b/i);
  return match ? (match[1].toUpperCase() as "A" | "B") : null;
}
