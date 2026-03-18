import React, { useState, useEffect } from "react";
import { Box, Text } from "ink";
import type { SessionHandle } from "../agent/fork-session.js";
import { extractText, isResult } from "../agent/fork-session.js";

const MAX_VISIBLE_LINES = 20;

export interface SessionStats {
  turns: number;
  cost: number;
  durationMs: number;
  done: boolean;
  error: string | null;
}

interface SessionStreamProps {
  handle: SessionHandle;
  onStats: (stats: SessionStats) => void;
  onDone: () => void;
}

export function SessionStream({ handle, onStats, onDone }: SessionStreamProps) {
  const [lines, setLines] = useState<string[]>([]);
  const [stats, setStats] = useState<SessionStats>({
    turns: 0,
    cost: 0,
    durationMs: 0,
    done: false,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    const startTime = Date.now();

    (async () => {
      let turns = 0;

      for await (const msg of handle.query) {
        if (cancelled) break;

        // Track turns from complete assistant messages
        if (msg.type === "assistant") {
          turns++;
        }

        // Extract displayable text
        const text = extractText(msg);
        if (text) {
          setLines((prev) => {
            const updated = [...prev, ...text.split("\n")];
            return updated.slice(-MAX_VISIBLE_LINES * 2); // buffer
          });
        }

        // Handle result
        if (isResult(msg)) {
          const result = msg as any;
          const finalStats: SessionStats = {
            turns: result.num_turns ?? turns,
            cost: result.total_cost_usd ?? 0,
            durationMs: result.duration_ms ?? Date.now() - startTime,
            done: true,
            error: result.is_error ? (result.errors?.[0] ?? "Unknown error") : null,
          };
          setStats(finalStats);
          onStats(finalStats);
          onDone();
          return;
        }

        // Update in-progress stats
        const current: SessionStats = {
          turns,
          cost: 0,
          durationMs: Date.now() - startTime,
          done: false,
          error: null,
        };
        setStats(current);
        onStats(current);
      }

      // Generator exhausted without result message
      if (!cancelled) {
        const finalStats: SessionStats = {
          ...stats,
          done: true,
          durationMs: Date.now() - startTime,
        };
        setStats(finalStats);
        onStats(finalStats);
        onDone();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = lines.slice(-MAX_VISIBLE_LINES);

  return (
    <Box flexDirection="column" flexGrow={1}>
      {visible.map((line, i) => (
        <Text key={i} wrap="truncate">
          {line}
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

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
