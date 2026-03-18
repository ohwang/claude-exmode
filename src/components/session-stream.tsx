import React, { useState, useEffect, useRef } from "react";
import { Box, Text } from "ink";
import type { SessionHandle } from "../agent/fork-session.js";
import { extractDisplay, isResult, type DisplayLine } from "../agent/fork-session.js";
import { log } from "../util/logger.js";

const MAX_VISIBLE_LINES = 30;

export interface SessionStats {
  turns: number;
  cost: number;
  durationMs: number;
  done: boolean;
  error: string | null;
  /** Full assistant text output from the session. */
  output: string;
}

interface SessionStreamProps {
  handle: SessionHandle;
  onStats: (stats: SessionStats) => void;
  onDone: () => void;
}

export function SessionStream({ handle, onStats, onDone }: SessionStreamProps) {
  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [stats, setStats] = useState<SessionStats>({
    turns: 0, cost: 0, durationMs: 0, done: false, error: null, output: "",
  });

  // Buffer for accumulating streaming text deltas for display
  const textBufRef = useRef("");
  // Buffer for accumulating the full assistant text output
  const outputBufRef = useRef("");

  useEffect(() => {
    let cancelled = false;
    const startTime = Date.now();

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
      setLines((prev) => [...prev, ...newLines].slice(-MAX_VISIBLE_LINES * 2));
    }

    (async () => {
      let turns = 0;
      let msgCount = 0;
      log.info(`SessionStream[${handle.label}]: starting to consume events`);

      for await (const msg of handle.query) {
        if (cancelled) break;
        msgCount++;

        if (msg.type !== "stream_event") {
          log.debug(`SessionStream[${handle.label}]: msg #${msgCount} type=${msg.type}${msg.type === "result" ? ` subtype=${(msg as any).subtype}` : ""}`);
        }

        if (msg.type === "assistant") {
          turns++;
        }

        const display = extractDisplay(msg);
        for (const item of display) {
          if (item.style === "text") {
            // Accumulate into both display buffer and output buffer
            textBufRef.current += item.text;
            outputBufRef.current += item.text;

            if (textBufRef.current.includes("\n")) {
              const parts = textBufRef.current.split("\n");
              textBufRef.current = parts.pop()!;
              const completedLines: DisplayLine[] = parts
                .filter((s) => s.length > 0)
                .map((text) => ({ text, style: "text" as const }));
              if (completedLines.length > 0) {
                setLines((prev) => [...prev, ...completedLines].slice(-MAX_VISIBLE_LINES * 2));
              }
            }
          } else {
            flushTextBuffer();
            // Also capture summaries in output (tool actions are useful context)
            if (item.style === "summary") {
              outputBufRef.current += `\n${item.text}\n`;
            }
            setLines((prev) => [...prev, item].slice(-MAX_VISIBLE_LINES * 2));
          }
        }

        if (isResult(msg)) {
          flushTextBuffer();
          const result = msg as any;
          const finalStats: SessionStats = {
            turns: result.num_turns ?? turns,
            cost: result.total_cost_usd ?? 0,
            durationMs: result.duration_ms ?? Date.now() - startTime,
            done: true,
            error: result.is_error ? (result.errors?.[0] ?? "Unknown error") : null,
            output: outputBufRef.current.trim(),
          };
          log.info(`SessionStream[${handle.label}]: completed — turns=${finalStats.turns}, cost=$${finalStats.cost.toFixed(2)}, output=${finalStats.output.length} chars`);
          setStats(finalStats);
          onStats(finalStats);
          onDone();
          return;
        }

        const current: SessionStats = {
          turns,
          cost: 0,
          durationMs: Date.now() - startTime,
          done: false,
          error: null,
          output: outputBufRef.current,
        };
        setStats(current);
        onStats(current);
      }

      flushTextBuffer();
      log.warn(`SessionStream[${handle.label}]: generator exhausted without result message (${msgCount} msgs, cancelled=${cancelled})`);
      if (!cancelled) {
        const finalStats: SessionStats = {
          ...stats,
          done: true,
          durationMs: Date.now() - startTime,
          output: outputBufRef.current.trim(),
        };
        setStats(finalStats);
        onStats(finalStats);
        onDone();
      }
    })().catch((err) => {
      log.error(`SessionStream[${handle.label}]: ${err.stack ?? err.message ?? err}`);
      const errorStats: SessionStats = {
        turns: 0, cost: 0, durationMs: Date.now() - startTime,
        done: true, error: String(err.message ?? err),
        output: outputBufRef.current.trim(),
      };
      setStats(errorStats);
      onStats(errorStats);
      onDone();
    });

    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = lines.slice(-MAX_VISIBLE_LINES);

  return (
    <Box flexDirection="column" flexGrow={1}>
      {visible.map((line, i) => (
        <Text key={i} wrap="truncate" color={styleColor(line.style)} dimColor={line.style === "summary"}>
          {line.style === "summary" ? `  ${line.text}` : line.text}
        </Text>
      ))}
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

function styleColor(style: DisplayLine["style"]): string | undefined {
  switch (style) {
    case "summary": return "yellow";
    case "tool": return "cyan";
    default: return undefined;
  }
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
