import React, { useState, useEffect, useRef } from "react";
import { Box, Text, useStdout } from "ink";
import type { JudgeHandle } from "../agent/judge-session.js";
import { extractDisplay, isResult } from "../agent/fork-session.js";
import type { DisplayLine } from "../agent/fork-session.js";
import { log } from "../util/logger.js";

const MAX_VISIBLE_LINES = 40;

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
  const { stdout } = useStdout();
  const rows = stdout?.rows ?? 40;
  const viewportHeight = Math.max(rows - 6, 10);

  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [status, setStatus] = useState<string>("Analyzing both approaches...");
  const textBufRef = useRef("");
  const outputBufRef = useRef("");

  useEffect(() => {
    let cancelled = false;

    function flushTextBuffer() {
      const buf = textBufRef.current;
      if (!buf) return;
      textBufRef.current = "";

      const parts = buf.split("\n").filter((s) => s.length > 0);
      if (parts.length === 0) return;

      const newLines: DisplayLine[] = parts.map((text) => ({
        text,
        style: "text" as const,
      }));
      setLines((prev) => [...prev, ...newLines].slice(-MAX_VISIBLE_LINES * 3));
    }

    (async () => {
      let msgCount = 0;
      log.info("JudgeView: starting to consume events");

      for await (const msg of handle.query) {
        if (cancelled) break;
        msgCount++;

        if (msg.type !== "stream_event") {
          log.debug(`JudgeView: msg #${msgCount} type=${msg.type}`);
        }

        const display = extractDisplay(msg);
        for (const item of display) {
          if (item.style === "text") {
            textBufRef.current += item.text;
            outputBufRef.current += item.text;

            if (textBufRef.current.includes("\n")) {
              const parts = textBufRef.current.split("\n");
              textBufRef.current = parts.pop()!;
              const completedLines: DisplayLine[] = parts
                .filter((s) => s.length > 0)
                .map((text) => ({ text, style: "text" as const }));
              if (completedLines.length > 0) {
                setLines((prev) => [...prev, ...completedLines].slice(-MAX_VISIBLE_LINES * 3));
              }
            }
          } else {
            flushTextBuffer();
            if (item.style === "summary") {
              outputBufRef.current += `\n${item.text}\n`;
            }
            setLines((prev) => [...prev, item].slice(-MAX_VISIBLE_LINES * 3));
          }
        }

        if (isResult(msg)) {
          flushTextBuffer();
          const output = outputBufRef.current.trim();
          const recommendation = extractRecommendation(output);
          log.info(`JudgeView: completed — recommendation=${recommendation}, output=${output.length} chars`);
          setStatus(recommendation ? `Recommends Approach ${recommendation}` : "Analysis complete");
          onComplete({
            recommendation,
            reasoning: output,
            done: true,
            error: (msg as any).is_error ? ((msg as any).errors?.[0] ?? "Unknown error") : null,
          });
          return;
        }
      }

      flushTextBuffer();
      log.warn(`JudgeView: generator exhausted without result (${msgCount} msgs)`);
      if (!cancelled) {
        const output = outputBufRef.current.trim();
        const recommendation = extractRecommendation(output);
        setStatus("Analysis complete");
        onComplete({
          recommendation,
          reasoning: output,
          done: true,
          error: null,
        });
      }
    })().catch((err) => {
      log.error(`JudgeView: ${err.stack ?? err.message ?? err}`);
      setStatus("Judge errored");
      onComplete({
        recommendation: null,
        reasoning: "",
        done: true,
        error: String(err.message ?? err),
      });
    });

    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = lines.slice(-viewportHeight);

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Box marginBottom={1}>
        <Text bold color="magenta">AI Judge </Text>
        <Text dimColor>— {status}</Text>
      </Box>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor="magenta"
        paddingX={1}
        height={viewportHeight + 2}
        overflow="hidden"
      >
        {visible.map((line, i) => (
          <Text key={i} wrap="truncate" color={styleColor(line.style)} dimColor={line.style === "summary"}>
            {line.style === "summary" ? `  ${line.text}` : line.text}
          </Text>
        ))}
      </Box>
    </Box>
  );
}

/** Extract the judge's recommendation from output text. */
function extractRecommendation(output: string): "A" | "B" | null {
  // Look for explicit "RECOMMENDATION: A" or "RECOMMENDATION: B" pattern
  const match = output.match(/RECOMMENDATION:\s*([AB])\b/i);
  if (match) {
    return match[1].toUpperCase() as "A" | "B";
  }
  return null;
}

function styleColor(style: DisplayLine["style"]): string | undefined {
  switch (style) {
    case "summary": return "yellow";
    case "tool": return "cyan";
    default: return undefined;
  }
}
