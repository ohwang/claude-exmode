import React from "react";
import { Box, Text } from "ink";
import type { SessionStats } from "./session-stream.js";

interface StatsBarProps {
  a: SessionStats | null;
  b: SessionStats | null;
}

export function StatsBar({ a, b }: StatsBarProps) {
  return (
    <Box flexDirection="row" gap={4}>
      <Text>
        <Text bold color="blue">A:</Text>{" "}
        {a ? formatStats(a) : "waiting..."}
      </Text>
      <Text>
        <Text bold color="green">B:</Text>{" "}
        {b ? formatStats(b) : "waiting..."}
      </Text>
    </Box>
  );
}

function formatStats(s: SessionStats): string {
  const dur = formatDuration(s.durationMs);
  const cost = s.cost > 0 ? ` | $${s.cost.toFixed(2)}` : "";
  const status = s.done
    ? s.error
      ? " [ERROR]"
      : " [DONE]"
    : "";
  return `${s.turns} turns | ${dur}${cost}${status}`;
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
