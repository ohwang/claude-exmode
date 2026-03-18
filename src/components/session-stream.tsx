import React, { useState, useEffect, useRef } from "react";
import { Box, Text } from "ink";
import type { SessionHandle } from "../agent/fork-session.js";
import { extractDisplay, isResult, type DisplayLine } from "../agent/fork-session.js";
import { log } from "../util/logger.js";

const MAX_VISIBLE_LINES = 30;
const FLUSH_INTERVAL_MS = 300;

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

/**
 * Extract a tool name from a display line for collapsing.
 * Returns null if not a collapsible tool line.
 */
function getToolName(item: DisplayLine): string | null {
  if (item.style === "tool") {
    // "[Read]" → "Read", "[Bash]" → "Bash"
    const match = item.text.match(/^\[(\w+)\]$/);
    return match ? match[1] : null;
  }
  if (item.style === "summary") {
    // Tool summaries like "Read src/foo.ts" → "Read"
    const match = item.text.match(/^(\w+)\s/);
    return match ? match[1] : null;
  }
  return null;
}

/** Format a tool counter line, e.g. "Read (x5), Bash (x2)" */
function formatToolCounter(counts: Map<string, number>): string {
  return [...counts.entries()]
    .map(([name, count]) => count > 1 ? `${name} (x${count})` : name)
    .join(", ");
}

export function SessionStream({ handle, onStats, onDone }: SessionStreamProps) {
  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [partial, setPartial] = useState("");
  const [stats, setStats] = useState<SessionStats>({
    turns: 0, cost: 0, durationMs: 0, done: false, error: null, output: "",
  });

  const textBufRef = useRef("");
  const outputBufRef = useRef("");
  // Track current tool-call streak for collapsing
  const toolCountsRef = useRef<Map<string, number>>(new Map());
  const inToolStreakRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const startTime = Date.now();

    function flushTextBuffer() {
      const buf = textBufRef.current;
      if (!buf) return;

      const parts = buf.split("\n");
      if (parts.length > 1) {
        textBufRef.current = parts.pop()!;
        const completedLines: DisplayLine[] = parts
          .filter((s) => s.length > 0)
          .map((text) => ({ text, style: "text" as const }));
        if (completedLines.length > 0) {
          setLines((prev) => [...prev, ...completedLines].slice(-MAX_VISIBLE_LINES * 2));
        }
      }
      setPartial(textBufRef.current);
    }

    function addToolItem(toolName: string) {
      const counts = toolCountsRef.current;
      if (!inToolStreakRef.current) {
        // Start a new tool streak
        counts.clear();
        inToolStreakRef.current = true;
      }
      counts.set(toolName, (counts.get(toolName) ?? 0) + 1);
      const counterText = formatToolCounter(counts);
      const counterLine: DisplayLine = { text: counterText, style: "tool" };

      if (counts.size === 1 && counts.get(toolName) === 1) {
        // First tool in streak — append new line
        setLines((prev) => [...prev, counterLine].slice(-MAX_VISIBLE_LINES * 2));
      } else {
        // Update the last line in place
        setLines((prev) => {
          const updated = [...prev];
          updated[updated.length - 1] = counterLine;
          return updated;
        });
      }
    }

    function addTextLines(newLines: DisplayLine[]) {
      // Text breaks any tool streak
      inToolStreakRef.current = false;
      toolCountsRef.current.clear();
      setLines((prev) => [...prev, ...newLines].slice(-MAX_VISIBLE_LINES * 2));
    }

    const flushTimer = setInterval(() => {
      if (!cancelled) flushTextBuffer();
    }, FLUSH_INTERVAL_MS);

    (async () => {
      let turns = 0;
      let msgCount = 0;
      let displayCount = 0;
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
        if (display.length > 0) displayCount++;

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
                addTextLines(completedLines);
              }
            }
            setPartial(textBufRef.current);
          } else {
            // Non-text item: flush any pending text first
            if (textBufRef.current) {
              const pending = textBufRef.current;
              textBufRef.current = "";
              setPartial("");
              if (pending.trim()) {
                addTextLines([{ text: pending, style: "text" }]);
              }
            }

            if (item.style === "summary") {
              outputBufRef.current += `\n${item.text}\n`;
            }

            // Collapse tool/summary items into a counter line
            const toolName = getToolName(item);
            if (toolName) {
              addToolItem(toolName);
            } else {
              // Non-collapsible item (e.g. status) — break streak, add as-is
              inToolStreakRef.current = false;
              toolCountsRef.current.clear();
              setLines((prev) => [...prev, item].slice(-MAX_VISIBLE_LINES * 2));
            }
          }
        }

        if (isResult(msg)) {
          if (textBufRef.current.trim()) {
            const remaining = textBufRef.current;
            textBufRef.current = "";
            addTextLines([{ text: remaining, style: "text" }]);
          }
          setPartial("");

          const result = msg as any;
          const finalStats: SessionStats = {
            turns: result.num_turns ?? turns,
            cost: result.total_cost_usd ?? 0,
            durationMs: result.duration_ms ?? Date.now() - startTime,
            done: true,
            error: result.is_error ? (result.errors?.[0] ?? "Unknown error") : null,
            output: outputBufRef.current.trim(),
          };
          log.info(`SessionStream[${handle.label}]: completed — turns=${finalStats.turns}, cost=$${finalStats.cost.toFixed(2)}, output=${finalStats.output.length} chars, displayItems=${displayCount}, msgs=${msgCount}`);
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

      if (textBufRef.current.trim()) {
        const remaining = textBufRef.current;
        textBufRef.current = "";
        addTextLines([{ text: remaining, style: "text" }]);
      }
      setPartial("");

      log.warn(`SessionStream[${handle.label}]: generator exhausted without result message (${msgCount} msgs, ${displayCount} display items, cancelled=${cancelled})`);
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

    return () => {
      cancelled = true;
      clearInterval(flushTimer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = lines.slice(-MAX_VISIBLE_LINES);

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

function styleColor(style: DisplayLine["style"]): string | undefined {
  switch (style) {
    case "summary": return "yellow";
    case "tool": return "cyan";
    case "status": return "magenta";
    default: return undefined;
  }
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
